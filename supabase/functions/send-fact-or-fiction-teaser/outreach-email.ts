// Shared helpers for Curi's reminder emails (re-engagement + setup reminders).
// An identical copy lives in each function folder so either can be deployed on its own.

export const SITE_URL = Deno.env.get("SITE_URL") ?? "https://www.trycuri.app";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

export const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Picks a variant, rotating by how many of these the person has already had. */
export function rotate<T>(items: T[], priorSends: number): T {
    return items[Math.abs(priorSends) % items.length];
}

export function unsubscribeUrl(token: string): string {
    return `${SUPABASE_URL}/functions/v1/unsubscribe?t=${encodeURIComponent(token)}`;
}

export interface EmailParts {
    preheader: string;
    headline: string;
    /** Trusted HTML for the body (callers escape any user/content values). */
    bodyHtml: string;
    ctaLabel: string;
    ctaUrl: string;
    unsubscribeLink: string;
}

export function emailShell(p: EmailParts): string {
    return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#F6F4EF;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
  <span style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(p.preheader)}</span>
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px;">
    <tr><td align="center">
      <table width="520" cellpadding="0" cellspacing="0" style="max-width:100%;background:#ffffff;border-radius:16px;border:1px solid #e8e4dc;overflow:hidden;">
        <tr><td style="background:#D8492F;padding:24px 32px;">
          <p style="margin:0;color:#ffffff;font-size:22px;font-weight:700;letter-spacing:-0.4px;">Curi</p>
          <p style="margin:6px 0 0;color:rgba(255,255,255,0.85);font-size:13px;">Your daily word &amp; fact journal</p>
        </td></tr>
        <tr><td style="padding:34px 32px 26px;">
          <p style="margin:0 0 14px;font-size:23px;line-height:1.3;font-weight:700;color:#1C2B3A;">${p.headline}</p>
          ${p.bodyHtml}
          <table cellpadding="0" cellspacing="0" style="margin-top:8px;">
            <tr><td style="background:#D8492F;border-radius:10px;">
              <a href="${esc(p.ctaUrl)}" style="display:block;padding:14px 28px;color:#ffffff;font-weight:700;font-size:15px;text-decoration:none;">${esc(p.ctaLabel)}</a>
            </td></tr>
          </table>
        </td></tr>
        <tr><td style="padding:0 32px 28px;">
          <p style="margin:0;font-size:12px;color:#8A949B;border-top:1px solid #f0ede7;padding-top:18px;line-height:1.65;">
            You're getting this because you created a Curi account.
            Not for you? <a href="${esc(p.unsubscribeLink)}" style="color:#8A949B;text-decoration:underline;">Unsubscribe</a> and we'll stop these reminders.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export const para = (html: string) =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:#1C2B3A;">${html}</p>`;

export const quote = (text: string) =>
    `<div style="margin:0 0 18px;padding:14px 16px;background:#FBF7F1;border:1px solid #F0EADD;border-radius:12px;font-size:15px;line-height:1.6;color:#1C2B3A;">${esc(text)}</div>`;

/** Sends through Resend with the one-click unsubscribe headers mail apps look for. */
export async function sendMarketingEmail(opts: {
    apiKey: string;
    from: string;
    to: string;
    subject: string;
    html: string;
    text?: string;
    unsubscribeLink: string;
}): Promise<boolean> {
    const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            from: opts.from,
            to: opts.to,
            subject: opts.subject,
            html: opts.html,
            ...(opts.text ? { text: opts.text } : {}),
            headers: {
                "List-Unsubscribe": `<${opts.unsubscribeLink}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
        }),
    });
    if (!res.ok) console.error(`Resend error for ${opts.to}:`, await res.text());
    return res.ok;
}
