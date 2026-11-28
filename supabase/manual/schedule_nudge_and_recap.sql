-- Evening nudge + weekly recap hourly jobs. ALREADY APPLIED to production; kept here as a record.
--
-- The caller secret lives only in Supabase Vault ('cron_secret', created by migration
-- 20261128100000) and is checked inside the database by check_cron_secret(). It is never in code,
-- git, or an edge-function secret.
--
-- Both jobs run every hour on the hour. Each user is only picked when it is the right local time
-- for them (8-9 PM for the nudge, Monday 9-10 AM for the recap) and is claimed once per day/week.
--
-- To see who would be messaged right now, without sending anything, run in the SQL editor:
--   select count(*) from public.claim_evening_nudges(false);
--   select count(*) from public.claim_weekly_recaps(false);
--
-- To turn them off again:
--   select cron.unschedule('evening-nudge-hourly');
--   select cron.unschedule('weekly-recap-hourly');

select cron.schedule('evening-nudge-hourly', '0 * * * *', $$
  select net.http_post(
    url := 'https://yetfoyuysgqksjwrelow.supabase.co/functions/v1/send-evening-nudge',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  )
$$);

select cron.schedule('weekly-recap-hourly', '0 * * * *', $$
  select net.http_post(
    url := 'https://yetfoyuysgqksjwrelow.supabase.co/functions/v1/send-weekly-recap',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  )
$$);

-- ── Admin send functions: cron now authenticates with the Vault secret (applied to production) ──
-- send-reengagement-email / send-reengagement-notifications / send-setup-reminders accept either an
-- admin's session (dashboard buttons) or the x-cron-secret header below. Anyone else gets 403.
-- Jobs: reengagement-push-daily (09:00), reengagement-email-daily (10:00), setup-reminders-daily (11:00).
-- daily-reminder-fact (10:00 UTC) now calls send-daily-fact-notification with the Vault cron secret (applied to production); the old job embedded a Supabase secret key in its command text.
-- prize-notifications-dispatch (every 5 min) now sends the Vault cron secret; send-prize-notifications refuses callers without it (applied to production).
-- Outreach limits (applied to production, migration 20261128140000): every email/push is logged in outreach_log; claim_outreach() decides who may be contacted (re-engagement email: 3+ days apart, max 2 per 7 days, paused 30 days after 4 unanswered; push: 2+ days apart, max 2 per 7 days; setup email: 3+ days apart, max 2 per 7 days, max 6 total). The three send functions and the daily cron jobs all go through it.
-- Gentle cadence (applied to production, migration 20261128150000): re-engagement email/push start after 3 days away, max 1 per 7 days, stop after 3 with no visit (resume when they return); setup reminder max 1 per 7 days, 3 in total. Long-contacted users were backfilled (outreach_log.backfilled) so they are sunset / get one final reminder.
-- Keep-nudging cadence (applied to production, migration 20261128160000): all outreach is up to 2 per rolling 7 days, 3+ days apart, with no stopping point. Schedule UTC: setup 11:00, email 14:00, push 16:00 (daily word 09:00 and fact 10:00 are separate).
-- Unsubscribe + variety (applied to production): reminder emails carry a footer unsubscribe link and List-Unsubscribe one-click headers (function `unsubscribe`, page /unsubscribed); unsubscribed people are excluded from re-engagement + setup emails. Wording rotates per person using outreach_log history (5 re-engagement email/push angles, 3 setup wordings).
