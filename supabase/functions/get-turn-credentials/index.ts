// supabase/functions/get-turn-credentials/index.ts
// Mints short-lived TURN relay credentials (Cloudflare Realtime TURN) for voice chat, so the
// relay secret never ships to the browser. Needs secrets: CF_TURN_KEY_ID, CF_TURN_API_TOKEN.

function corsHeaders(req: Request) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers":
      req.headers.get("Access-Control-Request-Headers") ??
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Max-Age": "86400",
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });

  const keyId = Deno.env.get("CF_TURN_KEY_ID");
  const token = Deno.env.get("CF_TURN_API_TOKEN");
  const headers = { ...corsHeaders(req), "Content-Type": "application/json" };
  if (!keyId || !token) {
    return new Response(JSON.stringify({ error: "TURN not configured" }), { status: 503, headers });
  }

  const res = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ttl: 86400 }),
    },
  );
  if (!res.ok) {
    return new Response(JSON.stringify({ error: "TURN provider error", status: res.status }), { status: 502, headers });
  }
  return new Response(await res.text(), { status: 200, headers });
});
