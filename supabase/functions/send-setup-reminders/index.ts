// supabase/functions/send-setup-reminders/index.ts
//
// Gentle nudges for people who signed up but haven't finished setting up (installed the app and/or
// turned on notifications). Who may be emailed (up to twice a week, 3+ days apart, never to anyone
// who unsubscribed) is decided by the database (claim_outreach). The wording changes each time and
// only asks for what is actually missing.
import { createClient } from "npm:@supabase/supabase-js@2";
import { SITE_URL, emailShell, esc, para, rotate, sendMarketingEmail, unsubscribeUrl } from "./outreach-email.ts";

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

interface Message {
    subject: string;
    preheader: string;
    headline: string;
    bodyHtml: string;
}

/** What is missing, phrased for each of the three wordings. */
function describeGap(missingInstall: boolean, missingNotifications: boolean) {
    if (missingInstall && missingNotifications) {
        return {
            action: "add Curi to your home screen and turn on notifications",
            benefit: "so your daily word and fact come to you, and Curi opens like any other app",
            quick: "adding Curi to your home screen and turning on notifications",
        };
    }
    if (missingInstall) {
        return {
            action: "add Curi to your home screen",
            benefit: "so it opens like any other app, one tap away",
            quick: "adding Curi to your home screen",
        };
    }
    return {
        action: "turn on notifications",
        benefit: "so your daily word and fact come to you instead of you having to remember",
        quick: "turning on notifications",
    };
}

function buildMessage(variant: number, name: string, missingInstall: boolean, missingNotifications: boolean): Message {
    const hi = esc(name);
    const gap = describeGap(missingInstall, missingNotifications);
    const variants: Message[] = [
        {
            subject: "Finish setting up Curi",
            preheader: `Just one more step: ${gap.action}.`,
            headline: `Hi ${hi}, one more step`,
            bodyHtml:
                para("Your Curi account is ready, but it isn't quite set up to deliver your daily discoveries yet.") +
                para(`To get the most out of it, ${gap.action}.`),
        },
        {
            subject: "Get your daily word delivered to you",
            preheader: "The easiest way to build the habit.",
            headline: `${hi}, make Curi effortless`,
            bodyHtml:
                para("People who set Curi up properly are far more likely to stick with it. Not because it's hard, but because it removes the remembering.") +
                para(`${gap.action.charAt(0).toUpperCase()}${gap.action.slice(1)} ${gap.benefit}.`),
        },
        {
            subject: "30 seconds to finish setting up Curi",
            preheader: `A quick favour: ${gap.quick}.`,
            headline: `Hi ${hi}, a quick one`,
            bodyHtml:
                para(`It takes about thirty seconds: ${gap.quick}. After that, Curi quietly does the rest.`) +
                para("You can change either setting any time."),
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

        const dryRun = new URL(req.url).searchParams.get("dry_run") === "1";

        // The database decides who may be contacted and reserves them in the same step, so a retry or
        // an overlapping run can never contact anyone twice.
        const { data: plan, error: planError } = await supabase.rpc("claim_outreach", {
            p_channel: "setup_email",
            p_days: 1,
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

        let sent = 0;
        let failed = 0;
        const failedLogIds: number[] = [];

        for (const p of people) {
            const msg = buildMessage(rotate([0, 1, 2], p.prior_sends ?? 0), p.name || "there", p.installed === false, p.notifications === false);
            const link = unsubscribeUrl(p.unsubscribe_token);
            const html = emailShell({
                preheader: msg.preheader,
                headline: msg.headline,
                bodyHtml: msg.bodyHtml,
                ctaLabel: "Finish setup",
                ctaUrl: `${SITE_URL}/settings`,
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
                await supabase.from("users").update({ setup_reminder_sent_at: new Date().toISOString() }).eq("id", p.user_id);
                sent++;
            } else {
                failed++;
                failedLogIds.push(p.log_id);
            }
        }

        // A failed send shouldn't use up the person's allowance.
        if (failedLogIds.length > 0) await supabase.rpc("release_outreach", { p_log_ids: failedLogIds });

        return new Response(
            JSON.stringify({ sent, skipped, skipped_breakdown: skippedBreakdown, failed, total_eligible: plan.audience }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
    } catch (err: any) {
        console.error("Setup reminders job failed:", err.message);
        return new Response(JSON.stringify({ error: err.message }), {
            status: 500,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
    }
});
