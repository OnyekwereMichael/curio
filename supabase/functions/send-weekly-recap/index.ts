// supabase/functions/send-weekly-recap/index.ts
//
// Settings > "Weekly recap email": a summary of the week that just ended, sent Monday morning in the
// user's own time. Run hourly by cron. The database decides who is due and claims them in the same
// step (claim_weekly_recaps), so nobody receives it twice.
//
// Call with ?dry_run=1 to see how many people WOULD get it, without sending or claiming anyone.
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const FROM_EMAIL = Deno.env.get("RESEND_FROM_EMAIL") ?? "business@curio.app";

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

interface Recap {
    o_user_id: string;
    o_email: string;
    o_name: string | null;
    o_days_active: number;
    o_xp: number;
    o_quizzes: number;
    o_perfect: number;
    o_streak: number;
    o_goal: number;
}

function buildCopy(r: Recap) {
    const days = r.o_days_active;
    const goal = r.o_goal;
    if (days === 0) {
        return {
            subject: "A fresh week on Curi",
            headline: "A fresh week, a fresh start",
            lead: "Last week got away from you, and that's okay. Curiosity doesn't keep score. This week, two minutes a day is all it takes.",
        };
    }
    if (days >= goal) {
        return {
            subject: `You hit your goal: ${days} days last week 🎉`,
            headline: `Goal hit: ${days} days`,
            lead: `You set out to show up ${goal} days a week and you did. That's how a habit gets built.`,
        };
    }
    return {
        subject: `Your week on Curi: ${days} of ${goal} days`,
        headline: `${days} of ${goal} days`,
        lead: `You showed up ${days} day${days === 1 ? "" : "s"} last week against a goal of ${goal}. ${goal - days} more and you'd have hit it. This week is yours.`,
    };
}

function stat(label: string, value: string) {
    return `<td align="center" style="padding:14px 6px;">
      <p style="margin:0;font-size:26px;font-weight:700;color:#1C2B3A;">${value}</p>
      <p style="margin:4px 0 0;font-size:11px;letter-spacing:0.5px;text-transform:uppercase;color:#7C8A93;">${label}</p>
    </td>`;
}

function buildHtml(r: Recap, copy: ReturnType<typeof buildCopy>): string {
    const first = esc((r.o_name ?? "").trim().split(/\s+/)[0] || "there");
    const quizLine =
        r.o_quizzes > 0
            ? `${r.o_quizzes} daily quiz${r.o_quizzes === 1 ? "" : "zes"} finished${r.o_perfect > 0 ? `, ${r.o_perfect} perfect` : ""}.`
            : "";
    return `
<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#F6F4EF;font-family:'Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px;">
    <tr><td align="center">
      <table width="520" cellpadding="0" cellspacing="0" style="max-width:100%;background:#ffffff;border-radius:16px;border:1px solid #e8e4dc;overflow:hidden;">
        <tr><td style="background:#D8492F;padding:28px 32px;">
          <p style="margin:0;color:#ffffff;font-size:24px;font-weight:700;letter-spacing:-0.5px;">Curi</p>
          <p style="margin:8px 0 0;color:rgba(255,255,255,0.8);font-size:13px;">Your week in review</p>
        </td></tr>
        <tr><td style="padding:36px 32px 12px;">
          <p style="margin:0 0 6px;font-size:14px;color:#7C8A93;">Hi ${first},</p>
          <p style="margin:0 0 14px;font-size:24px;font-weight:700;color:#1C2B3A;">${esc(copy.headline)}</p>
          <p style="margin:0 0 20px;font-size:14px;color:#1C2B3A;line-height:1.7;">${esc(copy.lead)}</p>
        </td></tr>
        <tr><td style="padding:0 32px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#F6F4EF;border-radius:12px;">
            <tr>
              ${stat("Days active", String(r.o_days_active))}
              ${stat("XP earned", String(r.o_xp))}
              ${stat("Day streak", String(r.o_streak))}
            </tr>
          </table>
          ${quizLine ? `<p style="margin:14px 0 0;font-size:13px;color:#7C8A93;text-align:center;">${esc(quizLine)}</p>` : ""}
        </td></tr>
        <tr><td style="padding:28px 32px 28px;">
          <table cellpadding="0" cellspacing="0"><tr><td style="background:#D8492F;border-radius:10px;">
            <a href="https://www.trycuri.app/home" style="display:block;padding:14px 28px;color:#ffffff;font-weight:700;font-size:15px;text-decoration:none;">Start this week &rarr;</a>
          </td></tr></table>
        </td></tr>
        <tr><td style="padding:0 32px 28px;">
          <p style="margin:0;font-size:11px;color:#A0AAB4;border-top:1px solid #f0ede7;padding-top:20px;line-height:1.6;">
            You get this because Weekly recap email is switched on. Turn it off any time in
            <a href="https://www.trycuri.app/settings" style="color:#A0AAB4;">Settings</a>.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

async function sendEmail(to: string, subject: string, html: string): Promise<boolean> {
    const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: `Curi <${FROM_EMAIL}>`, to, subject, html }),
    });
    if (!res.ok) {
        console.error("Resend error for weekly recap:", res.status, await res.text());
        return false;
    }
    return true;
}

Deno.serve(async (req) => {
    try {
        // Only cron (which reads the secret from Vault) may trigger sends. Fails closed on any error.
        const { data: authorised } = await supabase.rpc("check_cron_secret", {
            p_secret: req.headers.get("x-cron-secret"),
        });
        if (authorised !== true) return json({ error: "Unauthorized" }, 401);

        const dryRun = new URL(req.url).searchParams.get("dry_run") === "1";

        // Check this BEFORE claiming, so a missing key doesn't mark everyone as "sent" for the week.
        if (!dryRun && !RESEND_API_KEY) return json({ error: "RESEND_API_KEY is not configured" }, 503);

        const { data: due, error } = await supabase.rpc("claim_weekly_recaps", { p_claim: !dryRun });
        if (error) throw error;

        if (dryRun) return json({ dry_run: true, would_send_to: due?.length ?? 0 });

        let sent = 0;
        let failed = 0;
        for (const r of (due ?? []) as Recap[]) {
            const copy = buildCopy(r);
            const ok = await sendEmail(r.o_email, copy.subject, buildHtml(r, copy));
            if (ok) sent++;
            else failed++;
        }

        return json({ due: due?.length ?? 0, sent, failed });
    } catch (err: any) {
        console.error("Weekly recap job failed:", err.message);
        return json({ error: err.message }, 500);
    }
});
