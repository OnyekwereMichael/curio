-- Gentler, standard-app cadence for re-engagement and setup reminders (replaces the numbers in
-- 20261128140000):
--
--   re-engagement email   starts after 3 days away; at most 1 per 7 days; stops after 3 with no visit
--                         in between, and starts again only once the person comes back
--   re-engagement push    same (people with notifications on already get the daily word and fact)
--   setup reminder        at most 1 per 7 days; 3 in total
--
-- People already contacted far more than this under the old rules are treated as having used their
-- allowance (marked backfilled), so nobody gets a burst the day this ships.

alter table public.outreach_log add column if not exists backfilled boolean not null default false;

-- Dormant users were emailed about every other day for weeks (the daily job has run since Sept 12).
-- Count that history so they are sunset now instead of receiving three more.
insert into public.outreach_log (user_id, channel, sent_at, backfilled)
select u.id, 'reengage_email', l.sent_at - (n * interval '1 minute'), true
from public.users u
join lateral (select max(sent_at) as sent_at from public.outreach_log where user_id = u.id and channel = 'reengage_email') l on l.sent_at is not null
cross join generate_series(1, 2) n
where greatest(u.created_at, coalesce(u.last_seen_at, u.created_at)) < now() - interval '6 days';

-- People who were sent up to 5 setup emails in a few days get one final reminder, not three more.
insert into public.outreach_log (user_id, channel, sent_at, backfilled)
select u.id, 'setup_email', l.sent_at - interval '1 minute', true
from public.users u
join lateral (select max(sent_at) as sent_at from public.outreach_log where user_id = u.id and channel = 'setup_email') l on l.sent_at is not null
where (u.installed is false or u.notifications_enabled is false)
  and u.created_at < now() - interval '7 days';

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
    select
      7 as gap_days,
      case p_channel when 'setup_email' then 3 else null end as lifetime_cap,
      case when p_channel in ('reengage_email', 'reengage_push') then 3 else null end as sunset_after,
      greatest(p_days, 3) as away_days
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
         and l.sent_at > now() - interval '7 days') as week_count,
      (select count(*) from public.outreach_log l where l.user_id = aud.id and l.channel = p_channel) as total_count,
      (select count(*) from public.outreach_log l where l.user_id = aud.id and l.channel = p_channel
         and l.sent_at > coalesce(aud.last_seen_at, '-infinity'::timestamptz)) as since_visit
    from aud
  )
  select
    s.id, s.email, s.first_name, s.notification_token, s.installed, s.notifications_enabled,
    case
      when p_channel <> 'reengage_push' and s.email is null then 'no_contact'
      when c.lifetime_cap is not null and s.total_count >= c.lifetime_cap then 'lifetime_cap'
      when c.sunset_after is not null and s.since_visit >= c.sunset_after then 'paused'
      when s.week_count >= 1 then 'weekly_cap'
      when s.last_sent > now() - make_interval(days => c.gap_days) then 'recent'
      else 'eligible'
    end
  from stat s cross join cfg c;
$$;

revoke all on function public.outreach_verdicts(text, int) from public, anon, authenticated;
grant execute on function public.outreach_verdicts(text, int) to service_role;
