// supabase/functions/send-reengagement-notifications/index.ts
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY")!;
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY")!;
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT")!;

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

// Service role client — bypasses RLS to read all users. Never expose this key client-side.
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

// Echo back whatever headers the browser's preflight asks for. A fixed list breaks whenever
// supabase-js starts sending a new x-supabase-* header ("Failed to send a request to the Edge Function").
function buildCors(req: Request) {
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers":
            req.headers.get("Access-Control-Request-Headers") ??
            "authorization, x-client-info, apikey, content-type",
        "Access-Control-Max-Age": "86400",
    };
}

// Who may trigger a send: an admin signed in to the dashboard, or the scheduled job (which presents
// the secret kept in Supabase Vault, checked inside the database). Anyone else is refused.
async function isAuthorised(req: Request): Promise<boolean> {
    try {
        const cronSecret = req.headers.get("x-cron-secret");
        if (cronSecret) {
            const { data } = await supabase.rpc("check_cron_secret", { p_secret: cronSecret });
            return data === true;
        }
        const authHeader = req.headers.get("Authorization");
        if (!authHeader) return false;
        const { data: userData, error } = await supabase.auth.getUser(authHeader.replace("Bearer ", ""));
        if (error || !userData?.user) return false;
        const asCaller = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
            global: { headers: { Authorization: authHeader } },
        });
        const { data: isAdmin, error: adminErr } = await asCaller.rpc("is_admin");
        return !adminErr && isAdmin === true;
    } catch {
        return false;
    }
}

Deno.serve(async (req) => {
    const corsHeaders = buildCors(req);
    if (req.method === "OPTIONS") {
        return new Response("ok", { headers: corsHeaders });
    }

    if (!(await isAuthorised(req))) {
        return new Response(JSON.stringify({ error: "Admins only" }), {
            status: 403,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
    }

    try {
        const url = new URL(req.url);
        const inactiveDays = parseInt(url.searchParams.get("days") ?? "1", 10);
        const dryRun = url.searchParams.get("dry_run") === "1";

        // The database decides who may be contacted and reserves them in the same step, so a retry or
        // an overlapping run can never contact anyone twice.
        const { data: plan, error: planError } = await supabase.rpc("claim_outreach", {
            p_channel: "reengage_push",
            p_days: inactiveDays,
            p_claim: !dryRun,
        });
        if (planError) throw planError;

        const skippedBreakdown: Record<string, number> = plan.skipped ?? {};
        const skipped = Object.values(skippedBreakdown).reduce((a, b) => a + b, 0);
        const people: any[] = plan.eligible ?? [];

        if (dryRun) {
            return new Response(
                JSON.stringify({ dry_run: true, would_send: people.length, skipped, skipped_breakdown: skippedBreakdown, total_eligible: plan.audience }),
                { headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
        }

        const today = new Date().toISOString().split("T")[0];
        const [{ data: word }, { data: fact }] = await Promise.all([
            supabase.from("words").select("word").eq("publish_date", today).maybeSingle(),
            supabase.from("facts").select("hook_line").eq("publish_date", today).maybeSingle(),
        ]);

        // Five different angles, rotating by how many of these the person has already had. The ones that
        // need today's word or fact fall back to a general one if it is missing.
        const habit = { title: "Two minutes is all it takes", body: "One word, one fact. Open Curi and you're done for the day.", url: "/home" };
        const variants = [
            word
                ? { title: `Today's word: ${word.word}`, body: "Two minutes with it, whenever you're ready.", url: "/home" }
                : habit,
            fact?.hook_line ? { title: "Did you know?", body: fact.hook_line, url: "/home" } : habit,
            habit,
            { title: "Today's challenge is ready", body: "Five quick questions. Earn up to 10 XP.", url: "/play/daily" },
            { title: "We saved your spot", body: "Your words and progress are right where you left them.", url: "/home" },
        ];

        let sent = 0;
        let failed = 0;
        let cleaned = 0;
        const failedLogIds: number[] = [];

        for (const person of people) {
            const tokens: any[] = Array.isArray(person.token) ? person.token : person.token ? [person.token] : [];
            if (tokens.length === 0) {
                failedLogIds.push(person.log_id);
                continue;
            }

            const payload = JSON.stringify(variants[Math.abs(person.prior_sends ?? 0) % variants.length]);

            let hasSuccess = false;
            const deadEndpoints = new Set<string>();

            for (const token of tokens) {
                try {
                    await webpush.sendNotification(token, payload);
                    sent++;
                    hasSuccess = true;
                } catch (err: any) {
                    failed++;
                    if (err.statusCode === 404 || err.statusCode === 410) {
                        deadEndpoints.add(token.endpoint);
                        cleaned++;
                    } else {
                        console.error(`Re-engagement push failed for ${person.user_id} on endpoint ${token.endpoint}:`, err.message);
                    }
                }
            }

            if (hasSuccess) {
                await supabase.from("users").update({ reengagement_push_sent_at: new Date().toISOString() }).eq("id", person.user_id);
            } else {
                failedLogIds.push(person.log_id);
            }

            if (deadEndpoints.size > 0) {
                const newTokens = tokens.filter((t: any) => !deadEndpoints.has(t.endpoint));
                if (newTokens.length === 0) {
                    await supabase.from("users").update({ notifications_enabled: false, notification_token: null }).eq("id", person.user_id);
                } else {
                    await supabase.from("users").update({ notification_token: newTokens }).eq("id", person.user_id);
                }
            }
        }

        // A failed send shouldn't use up the person's allowance.
        if (failedLogIds.length > 0) await supabase.rpc("release_outreach", { p_log_ids: failedLogIds });

        return new Response(
            JSON.stringify({ sent, skipped, skipped_breakdown: skippedBreakdown, failed, cleaned, total_eligible: plan.audience, inactive_threshold_days: inactiveDays }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
    } catch (err: any) {
        console.error("Re-engagement push job failed:", err.message);
        return new Response(JSON.stringify({ error: err.message }), {
            status: 500,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
    }
});
