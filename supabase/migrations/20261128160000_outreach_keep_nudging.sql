-- Win-back, not give-up: keep nudging at 2 per week until the person returns or finishes setup.
-- Replaces the "stop after 3" / "3 setup reminders in total" rules from 20261128150000.
--
--   all three channels  start after 3 days away (setup: whenever setup is incomplete),
--                       at most 2 per rolling 7 days, at least 3 days apart, never stops
--
-- Schedule (UTC), spread out so nothing lands on top of the daily word (09:00) / fact (10:00) pushes:
--   reengagement-email-daily 14:00, reengagement-push-daily 16:00, setup-reminders-daily 11:00
delete from public.outreach_log where backfilled;

create or replace function public.outreach_verdicts(p_channel text, p_days int default 1)
returns table (
  o_user_id uuid, o_email text, o_name text, o_token jsonb,
  o_installed boolean, o_notifications boolean, o_reason text
)
language sql
stable
security definer
set search_path = public
as $$
  with cfg as (
    select 3 as gap_days, 2 as week_cap, greatest(p_days, 3) as away_days
  ),
  aud as (
    select
      u.id, u.last_seen_at, u.installed, u.notifications_enabled, u.notification_token,
      coalesce(nullif(u.email, ''), a.email) as email,
      coalesce(
        nullif(split_part(coalesce(u.full_name, ''), ' ', 1), ''),
        nullif(split_part(coalesce(a.raw_user_meta_data ->> 'full_name', ''), ' ', 1), ''),
        nullif(a.raw_user_meta_data ->> 'first_name', '')
      ) as first_name
    from public.users u
    left join auth.users a on a.id = u.id
    cross join cfg c
    where case p_channel
      when 'reengage_email' then u.last_seen_at is null or u.last_seen_at < now() - make_interval(days => c.away_days)
      when 'reengage_push' then u.notifications_enabled is true and u.notification_token is not null
        and (u.last_seen_at is null or u.last_seen_at < now() - make_interval(days => c.away_days))
      when 'setup_email' then u.installed is false or u.notifications_enabled is false
      else false end
  ),
  stat as (
    select aud.*,
      (select max(l.sent_at) from public.outreach_log l where l.user_id = aud.id and l.channel = p_channel) as last_sent,
      (select count(*) from public.outreach_log l where l.user_id = aud.id and l.channel = p_channel
         and l.sent_at > now() - interval '7 days') as week_count
    from aud
  )
  select
    s.id, s.email, s.first_name, s.notification_token, s.installed, s.notifications_enabled,
    case
      when p_channel <> 'reengage_push' and s.email is null then 'no_contact'
      when s.week_count >= c.week_cap then 'weekly_cap'
      when s.last_sent > now() - make_interval(days => c.gap_days) then 'recent'
      else 'eligible'
    end
  from stat s cross join cfg c;
$$;

revoke all on function public.outreach_verdicts(text, int) from public, anon, authenticated;
grant execute on function public.outreach_verdicts(text, int) to service_role;

select cron.alter_job(jobid, schedule := '0 16 * * *') from cron.job where jobname = 'reengagement-push-daily';
select cron.alter_job(jobid, schedule := '0 14 * * *') from cron.job where jobname = 'reengagement-email-daily';
