// supabase/functions/send-reengagement-email/index.ts
//
// "We miss you" emails for people who made an account but stopped coming. Who may be emailed (up to
// twice a week, 3+ days apart, never to anyone who unsubscribed) is decided by the database
// (claim_outreach). Each person gets a different message each time, rotating through five angles.
import { createClient } from "npm:@supabase/supabase-js@2";
import { SITE_URL, emailShell, esc, para, quote, rotate, sendMarketingEmail, unsubscribeUrl } from "./outreach-email.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
const FROM_EMAIL = Deno.env.get("RESEND_FROM_EMAIL") ?? "business@curio.app";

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

interface Today {
    word?: string;
    factHook?: string;
}

interface Message {
    subject: string;
    preheader: string;
    headline: string;
    bodyHtml: string;
    ctaLabel: string;
    ctaPath: string;
}

/** Five different angles. Ones that need today's word or fact fall back to a general one if it is missing. */
function buildMessage(variant: number, name: string, today: Today): Message {
    const hi = esc(name);
    const habit: Message = {
        subject: "Two minutes is all it takes",
        preheader: "One word, one fact, and you're done for the day.",
        headline: `Hey ${hi}, no catching up needed`,
        bodyHtml:
            para("There's nothing to make up and no backlog waiting. Open Curi, spend two minutes with today's word and fact, and you're done for the day.") +
            para("That's the whole habit."),
        ctaLabel: "Take two minutes",
        ctaPath: "/home",
    };

    const variants: Message[] = [
        today.word
            ? {
                  subject: `"${today.word}" is waiting for you on Curi`,
                  preheader: "Today's word, ready when you are.",
                  headline: `Hey ${hi}, today's word is "${esc(today.word)}"`,
                  bodyHtml:
                      para("A new word shows up every day, and today's is a good one. It takes about a minute to learn what it means and how to use it.") +
                      para("Come and see it before the day is out."),
                  ctaLabel: "See today's word",
                  ctaPath: "/home",
              }
            : habit,
        today.factHook
            ? {
                  subject: `Did you know? ${today.factHook}`.slice(0, 120),
                  preheader: "Today's fact on Curi.",
                  headline: `Hey ${hi}, here's something worth knowing`,
                  bodyHtml:
                      quote(today.factHook) +
                      para("That's today's fact on Curi. There's a new one every day, along with a word to go with it."),
                  ctaLabel: "Read the full fact",
                  ctaPath: "/home",
              }
            : habit,
        habit,
        {
            subject: "Five questions, a minute, and some XP",
            preheader: "Today's daily challenge is open.",
            headline: `Hey ${hi}, today's challenge is open`,
            bodyHtml:
                para("The daily challenge is five quick word questions, and everyone gets the same ones. Every correct answer earns you XP.") +
                para("It takes about a minute, and you only get one try, so make it count."),
            ctaLabel: "Play today's challenge",
            ctaPath: "/play/daily",
        },
        {
            subject: "Your spot on Curi is saved",
            preheader: "Your words and progress are right where you left them.",
            headline: `Hey ${hi}, your progress is waiting`,
            bodyHtml:
                para("Nothing is lost. Your saved words and everything you've learned are right where you left them.") +
                para("Come back whenever you're ready and pick up from there. A fresh streak starts the day you do."),
            ctaLabel: "Pick up where I left off",
            ctaPath: "/home",
        },
    ];

    return variants[variant];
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
        if (!RESEND_API_KEY) {
            return new Response(JSON.stringify({ error: "RESEND_API_KEY is not configured" }), {
                status: 503,
                headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
        }

        const url = new URL(req.url);
        const inactiveDays = parseInt(url.searchParams.get("days") ?? "1", 10);
        const dryRun = url.searchParams.get("dry_run") === "1";

        // The database decides who may be contacted and reserves them in the same step, so a retry or
        // an overlapping run can never contact anyone twice.
        const { data: plan, error: planError } = await supabase.rpc("claim_outreach", {
            p_channel: "reengage_email",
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

        const day = new Date().toISOString().split("T")[0];
        const [{ data: word }, { data: fact }] = await Promise.all([
            supabase.from("words").select("word").eq("publish_date", day).maybeSingle(),
            supabase.from("facts").select("hook_line").eq("publish_date", day).maybeSingle(),
        ]);
        const today: Today = { word: word?.word ?? undefined, factHook: fact?.hook_line ?? undefined };

        let sent = 0;
        let failed = 0;
        const failedLogIds: number[] = [];

        for (const p of people) {
            const msg = buildMessage(rotate([0, 1, 2, 3, 4], p.prior_sends ?? 0), p.name || "there", today);
            const link = unsubscribeUrl(p.unsubscribe_token);
            const html = emailShell({
                preheader: msg.preheader,
                headline: msg.headline,
                bodyHtml: msg.bodyHtml,
                ctaLabel: msg.ctaLabel,
                ctaUrl: `${SITE_URL}${msg.ctaPath}`,
                unsubscribeLink: link,
            });

            const ok = await sendMarketingEmail({
                apiKey: RESEND_API_KEY,
                from: `Michael from Curi <${FROM_EMAIL}>`,
                to: p.email,
                subject: msg.subject,
                html,
                unsubscribeLink: link,
            });

            if (ok) {
                await supabase.from("users").update({ reengagement_email_sent_at: new Date().toISOString() }).eq("id", p.user_id);
                sent++;
            } else {
                failed++;
                failedLogIds.push(p.log_id);
            }
        }

        // A failed send shouldn't use up the person's allowance.
        if (failedLogIds.length > 0) await supabase.rpc("release_outreach", { p_log_ids: failedLogIds });

        return new Response(
            JSON.stringify({ sent, skipped, skipped_breakdown: skippedBreakdown, failed, total_eligible: plan.audience, inactive_threshold_days: inactiveDays }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
    } catch (err: any) {
        console.error("Re-engagement email job failed:", err.message);
        return new Response(JSON.stringify({ error: err.message }), {
            status: 500,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
    }
});
