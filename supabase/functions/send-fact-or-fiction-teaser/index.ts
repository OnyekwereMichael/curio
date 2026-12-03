// supabase/functions/send-fact-or-fiction-teaser/index.ts
//
// Announcement emails for the Fact or Fiction launch (Friday 4 Dec 2026). Stage 1 (fof-teaser-1) went out Mon 30 Nov; stage 2 (fof-teaser-2, "The Venus answer is in") goes out Thu 3 Dec.
//   POST {}                         send to everyone not yet sent this stage (skips unsubscribed)
//   POST ?dry_run=1                 count only, sends nothing
//   POST ?test_to=you@example.com   sends one copy to that address, logs nothing
// Callable by an admin (dashboard button) or the scheduled job (x-cron-secret).
import { createClient } from "npm:@supabase/supabase-js@2";
import { SITE_URL, esc, sendMarketingEmail, unsubscribeUrl } from "./outreach-email.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
const FROM_EMAIL = Deno.env.get("RESEND_FROM_EMAIL") ?? "business@mail.trycuri.app";

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

const HEADER_IMAGE = `${SITE_URL}/fact-or-fiction-header-2.gif`;
const FONT = "-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica Neue,Arial,sans-serif";

function buildCors(req: Request) {
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers":
            req.headers.get("Access-Control-Request-Headers") ?? "authorization, x-client-info, apikey, content-type",
        "Access-Control-Max-Age": "86400",
    };
}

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

function buildHtml(firstName: string, unsubscribeLink: string): string {
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>The Venus answer is in</title></head>
<body style="margin:0;padding:0;background:#F6F4F0;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">One day until Fact or Fiction. Are you ready?</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F6F4F0"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#FFFFFF;border:1px solid #EFEADE;border-radius:24px;overflow:hidden;">
<tr><td bgcolor="#D7442F" style="background:#D7442F;background-image:linear-gradient(135deg,#D7442F,#C34027);padding:36px 36px 0;font-family:${FONT};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="top"><div style="font-size:36px;font-weight:700;color:#FFFFFF;line-height:1;">Curi</div><div style="font-size:16px;color:#FFFFFF;margin-top:12px;">Your daily word &amp; fact journal</div></td>
<td align="right" valign="top"><span style="display:inline-block;background:#E2634D;color:#FFFFFF;font-size:14px;font-weight:700;padding:7px 14px;border-radius:999px;white-space:nowrap;">Thu 3 Dec</span></td>
</tr></table>
<div style="font-size:32px;font-weight:700;color:#FFFFFF;margin-top:30px;line-height:1.15;">Venus checked.<br>Goldfish next.</div>
<div style="font-size:16px;color:#FBF7F1;margin-top:8px;padding-bottom:6px;">Fact or Fiction goes live tomorrow, Friday 4 December</div>
</td></tr>
<tr><td bgcolor="#C34027" style="background:#C34027;padding:0;line-height:0;font-size:0;"><img src="${HEADER_IMAGE}" width="600" alt="A spinning Venus with a moon, next to a countdown card showing 1 day to go" style="display:block;width:100%;max-width:600px;height:auto;border:0;"></td></tr>
<tr><td height="6" bgcolor="#F0A18A" style="height:6px;line-height:6px;font-size:0;background:#F0A18A;">&nbsp;</td></tr>
<tr><td style="padding:42px 36px 12px;font-family:${FONT};">
<div style="font-size:32px;font-weight:700;color:#1C2B3A;margin:0 0 22px;">Hi ${esc(firstName)},</div>
<div style="font-size:18px;line-height:1.75;color:#7A8691;margin:0 0 22px;">One day to go. Fact or Fiction goes live <b style="color:#D7442F;">tomorrow, Friday 4 December</b>. First, the answer you've been waiting for.</div>
<div style="background:#FBF7F1;border:1px solid #EFEADE;border-radius:20px;padding:26px 28px;margin:0 0 30px;">
<div style="font-size:12px;font-weight:700;color:#D7442F;letter-spacing:0.8px;">THE VENUS ANSWER</div>
<div style="font-size:22px;font-weight:700;color:#1C2B3A;margin:8px 0 12px;">Fact.</div>
<div style="font-size:17px;line-height:1.7;color:#1C2B3A;">Venus spins so slowly that one day there lasts about 243 Earth days. Its year, going around the Sun, takes only about 225. So yes, a day on Venus really is longer than its year.</div>
</div>
<div style="font-size:18px;line-height:1.75;color:#7A8691;margin:0 0 38px;">That's the whole idea behind Fact or Fiction. The stuff that sounds fake is often the stuff that's true, and the other way round.</div>
<div style="background:#FBF7F1;border:1px dashed #F0A18A;border-radius:20px;padding:24px 28px;margin:0 0 38px;">
<div style="font-size:12px;font-weight:700;color:#D7442F;letter-spacing:0.8px;">ROUND TWO</div>
<div style="font-size:19px;font-weight:700;color:#1C2B3A;margin:8px 0 10px;line-height:1.4;">Goldfish only have a 3 second memory.</div>
<div style="font-size:15px;color:#7A8691;line-height:1.6;">Fact or fiction? Trust your gut. The answer lands tomorrow, Friday 4 December, with the game.</div>
</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#D7442F" style="border-radius:16px;"><a href="${esc(SITE_URL)}/home" style="display:inline-block;padding:20px 38px;font-size:19px;font-weight:700;color:#FFFFFF;text-decoration:none;">Open Curi</a></td></tr></table>
<div style="font-size:15px;color:#7A8691;margin-top:20px;">P.S. Tomorrow morning, we reveal the goldfish answer and the game goes live.</div>
<div style="border-top:1px solid #EFEADE;margin:40px 0 22px;"></div>
<div style="font-size:14px;color:#A9B2B8;line-height:1.8;padding-bottom:30px;">You're receiving this because you signed up for Curi.<br>&#10022; Curi &middot; Learn something new, one day at a time.<br><a href="${esc(unsubscribeLink)}" style="color:#A9B2B8;">Unsubscribe</a></div>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

function buildText(firstName: string, unsubscribeLink: string): string {
    return `Hi ${firstName},

One day to go. Fact or Fiction goes live tomorrow, Friday 4 December. First, the answer you've been waiting for.

THE VENUS ANSWER
Fact. Venus spins so slowly that one day there lasts about 243 Earth days. Its year, going around the Sun, takes only about 225. So yes, a day on Venus really is longer than its year.

That's the whole idea behind Fact or Fiction. The stuff that sounds fake is often the stuff that's true, and the other way round.

ROUND TWO
Goldfish only have a 3 second memory.
Fact or fiction? Trust your gut. The answer lands tomorrow, Friday 4 December, with the game.

Open Curi: ${SITE_URL}/home

P.S. Tomorrow morning, we reveal the goldfish answer and the game goes live.

You're receiving this because you signed up for Curi.
Unsubscribe: ${unsubscribeLink}`;
}

const json = (body: unknown, cors: Record<string, string>, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
    const cors = buildCors(req);
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
    if (!(await isAuthorised(req))) return json({ error: "Admins only" }, cors, 403);
    if (!RESEND_API_KEY) return json({ error: "RESEND_API_KEY is not configured" }, cors, 503);

    try {
        const url = new URL(req.url);
        const dryRun = url.searchParams.get("dry_run") === "1";
        const testTo = url.searchParams.get("test_to");
        const campaign = "fof-teaser-2";
        const subject = "The Venus answer is in";
        const from = `Michael from Curi <${FROM_EMAIL}>`;

        // Never send an email whose header picture is not live yet.
        const img = await fetch(HEADER_IMAGE, { method: "HEAD" });
        // The site falls back to index.html for unknown paths (200 + text/html), so check the type too.
        if (!img.ok || !(img.headers.get("content-type") ?? "").startsWith("image/")) return json({ error: `Header image not live yet (${HEADER_IMAGE} returned ${img.status} ${img.headers.get("content-type")}). Deploy the site first.` }, cors, 409);

        if (testTo) {
            const link = `${SITE_URL}/unsubscribed`;
            const ok = await sendMarketingEmail({ apiKey: RESEND_API_KEY, from, to: testTo, subject: `[TEST] ${subject}`, html: buildHtml("there", link), text: buildText("there", link), unsubscribeLink: link });
            return json({ test: true, sent: ok ? 1 : 0 }, cors, ok ? 200 : 502);
        }

        const { data: users, error } = await supabase
            .from("users")
            .select("id, email, full_name, unsubscribe_token, email_unsubscribed_at")
            .not("email", "is", null);
        if (error) throw error;
        const { data: done } = await supabase.from("campaign_sends").select("user_id").eq("campaign", campaign);
        const already = new Set((done ?? []).map((r: any) => r.user_id));

        const people = (users ?? []).filter((u: any) => u.email && !u.email_unsubscribed_at && !already.has(u.id));
        const stats = {
            total_users: users?.length ?? 0,
            skipped_unsubscribed: (users ?? []).filter((u: any) => u.email_unsubscribed_at).length,
            skipped_already_sent: already.size,
        };
        if (dryRun) return json({ dry_run: true, would_send: people.length, ...stats }, cors);

        let sent = 0, failed = 0;
        for (const u of people) {
            const name = (u.full_name ? String(u.full_name).trim().split(/\s+/)[0] : "") || "there";
            const link = unsubscribeUrl(u.unsubscribe_token);
            // Reserve first, so an overlapping run cannot double-send; release if the send fails.
            const { error: claimErr } = await supabase.from("campaign_sends").insert({ campaign, user_id: u.id, email: u.email });
            if (claimErr) continue;
            const ok = await sendMarketingEmail({ apiKey: RESEND_API_KEY, from, to: u.email, subject, html: buildHtml(name, link), text: buildText(name, link), unsubscribeLink: link });
            if (ok) sent++;
            else {
                failed++;
                await supabase.from("campaign_sends").delete().eq("campaign", campaign).eq("user_id", u.id);
            }
            await new Promise((r) => setTimeout(r, 120));
        }
        return json({ sent, failed, ...stats }, cors);
    } catch (err: any) {
        console.error("Fact or Fiction teaser failed:", err.message);
        return json({ error: err.message }, cors, 500);
    }
});
