// supabase/functions/send-evening-nudge/index.ts
//
// Settings > "Evening nudge": one quiet push at 8 PM (the user's own time) if they haven't played.
// Run hourly by cron. The database decides who is due and marks them as claimed in the same step
// (claim_evening_nudges), so an overlapping or retried run can never ping anyone twice.
//
// Call with ?dry_run=1 to see how many people WOULD be pinged, without sending or claiming anyone.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY")!;
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY")!;
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT")!;

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function nudgeCopy(streak: number, name: string | null) {
    const first = (name ?? "").trim().split(/\s+/)[0];
    const hi = first ? `${first}, ` : "";
    if (streak >= 2) {
        return {
            title: `Keep your ${streak}-day streak alive 🔥`,
            body: `${hi}a word and a fact take two minutes. Don't let today slip by.`,
        };
    }
    return {
        title: "Your word is waiting 📖",
        body: `${hi}two quiet minutes with today's word and fact. That's all it takes.`,
    };
}

Deno.serve(async (req) => {
    try {
        // Only cron (which reads the secret from Vault) may trigger sends. Fails closed on any error.
        const { data: authorised } = await supabase.rpc("check_cron_secret", {
            p_secret: req.headers.get("x-cron-secret"),
        });
        if (authorised !== true) return json({ error: "Unauthorized" }, 401);

        const dryRun = new URL(req.url).searchParams.get("dry_run") === "1";

        const { data: due, error } = await supabase.rpc("claim_evening_nudges", { p_claim: !dryRun });
        if (error) throw error;

        if (dryRun) return json({ dry_run: true, would_send_to: due?.length ?? 0 });

        let sent = 0;
        let failed = 0;
        let cleaned = 0;

        for (const user of due ?? []) {
            const tokens: any[] = Array.isArray(user.o_token) ? user.o_token : user.o_token ? [user.o_token] : [];
            if (tokens.length === 0) continue;

            const { title, body } = nudgeCopy(user.o_streak ?? 0, user.o_name);
            const payload = JSON.stringify({ title, body, url: "/home", tag: "evening-nudge" });
            const dead = new Set<string>();

            for (const token of tokens) {
                try {
                    await webpush.sendNotification(token, payload);
                    sent++;
                } catch (err: any) {
                    failed++;
                    if (err.statusCode === 404 || err.statusCode === 410) {
                        dead.add(token.endpoint);
                        cleaned++;
                    } else {
                        console.error(`Evening nudge failed for ${user.o_user_id}:`, err.message);
                    }
                }
            }

            // Drop subscriptions the browser says are gone, same as the other push jobs.
            if (dead.size > 0) {
                const alive = tokens.filter((t) => !dead.has(t.endpoint));
                await supabase
                    .from("users")
                    .update(alive.length === 0 ? { notifications_enabled: false, notification_token: null } : { notification_token: alive })
                    .eq("id", user.o_user_id);
            }
        }

        return json({ due: due?.length ?? 0, sent, failed, cleaned });
    } catch (err: any) {
        console.error("Evening nudge job failed:", err.message);
        return json({ error: err.message }, 500);
    }
});
