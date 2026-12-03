// supabase/functions/get-turn-credentials/index.ts
// Returns TURN relay servers for voice chat so the password never ships in the frontend bundle.
// Metered static credentials: secrets METERED_USERNAME + METERED_PASSWORD.
// Metered legacy API key (optional): METERED_DOMAIN + METERED_API_KEY.
// Cloudflare (optional): CF_TURN_KEY_ID + CF_TURN_API_TOKEN.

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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  const headers = { ...corsHeaders(req), "Content-Type": "application/json" };
  const fail = (error: string, status: number) =>
    new Response(JSON.stringify({ error }), { status, headers });

  const user = Deno.env.get("METERED_USERNAME")?.trim();
  const pass = Deno.env.get("METERED_PASSWORD")?.trim();
  if (user && pass) {
    const host = "global.relay.metered.ca";
    const iceServers = [
      { urls: `stun:stun.relay.metered.ca:80` },
      {
        urls: [
          `turn:${host}:80`,
          `turn:${host}:80?transport=tcp`,
          `turn:${host}:443`,
          `turns:${host}:443?transport=tcp`,
        ],
        username: user,
        credential: pass,
      },
    ];
    return new Response(JSON.stringify({ iceServers }), { status: 200, headers });
  }

  const domain = Deno.env.get("METERED_DOMAIN");
  const apiKey = Deno.env.get("METERED_API_KEY");
  if (domain && apiKey) {
    const res = await fetch(
      `https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`,
    );
    if (!res.ok) return fail(`Metered error ${res.status}`, 502);
    return new Response(JSON.stringify({ iceServers: await res.json() }), { status: 200, headers });
  }

  const keyId = Deno.env.get("CF_TURN_KEY_ID");
  const token = Deno.env.get("CF_TURN_API_TOKEN");
  if (keyId && token) {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: 86400 }),
      },
    );
    if (!res.ok) return fail(`Cloudflare error ${res.status}`, 502);
    return new Response(await res.text(), { status: 200, headers });
  }

  return fail("TURN not configured", 503);
});
