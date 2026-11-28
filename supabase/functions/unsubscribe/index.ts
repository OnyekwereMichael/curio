// supabase/functions/unsubscribe/index.ts
//
// One-click opt-out from Curi's reminder emails (re-engagement + setup reminders).
//   GET  ?t=<token>            unsubscribes, then sends the person to the friendly confirmation page
//   GET  ?t=<token>&undo=1     puts them back on the list
//   POST ?t=<token>            RFC 8058 one-click (what Gmail/Apple Mail send for the List-Unsubscribe header)
//
// The token is a random per-person id that only ever appears in that person's own emails.
// No sign-in is needed (it has to work from an email), and nothing but the opt-out flag is changed.
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SITE_URL = Deno.env.get("SITE_URL") ?? "https://www.trycuri.app";

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const redirect = (path: string) => new Response(null, { status: 302, headers: { Location: `${SITE_URL}${path}` } });
const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const token = url.searchParams.get("t") ?? "";
  const undo = url.searchParams.get("undo") === "1";
  const isPost = req.method === "POST";

  if (!UUID.test(token)) return isPost ? text("Invalid link", 400) : redirect("/unsubscribed?error=1");

  try {
    const { data: matched, error } = await supabase.rpc("set_email_unsubscribed", {
      p_token: token,
      p_unsubscribed: !undo,
    });
    if (error) throw error;

    if (isPost) return matched ? text("OK") : text("Unknown link", 404);
    if (!matched) return redirect("/unsubscribed?error=1");
    return redirect(undo ? `/unsubscribed?resubscribed=1&t=${token}` : `/unsubscribed?t=${token}`);
  } catch (err: any) {
    console.error("unsubscribe failed:", err?.message);
    return isPost ? text("Something went wrong", 500) : redirect("/unsubscribed?error=1");
  }
});
