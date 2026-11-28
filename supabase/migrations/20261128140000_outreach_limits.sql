-- Outreach limits: one place that decides who may be emailed / pushed, so the admin buttons and the
-- daily schedules can never double up or spam.
--
-- Rules (per user, per channel):
--   reengage_email  at least 3 days apart, at most 2 in any 7 days, paused 30 days after 4 emails
--                   in a row with no visit in between
--   reengage_push   at least 2 days apart, at most 2 in any 7 days
--   setup_email     at least 3 days apart, at most 2 in any 7 days, at most 6 in total
--
-- Before this, only the LAST send time was stored, and setup reminders had a lifetime cap of 5 that
-- the daily job used up in five days, locking 63 users out for good. Every send is now logged.

create table if not exists public.outreach_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  channel text not null check (channel in ('reengage_email', 'reengage_push', 'setup_email')),
  sent_at timestamptz not null default now()
);
create index if not exists outreach_log_user_channel_idx on public.outreach_log (user_id, channel, sent_at desc);

alter table public.outreach_log enable row level security;
-- No policies on purpose: only the service role (edge functions) and security-definer functions touch it.

-- Backfill from the old "last sent" columns, so nobody is contacted again the moment this ships.
insert into public.outreach_log (user_id, channel, sent_at)
select id, 'reengage_email', reengagement_email_sent_at from public.users where reengagement_email_sent_at is not null;
insert into public.outreach_log (user_id, channel, sent_at)
select id, 'reengage_push', reengagement_push_sent_at from public.users where reengagement_push_sent_at is not null;
insert into public.outreach_log (user_id, channel, sent_at)
select id, 'setup_email', setup_reminder_sent_at from public.users where setup_reminder_sent_at is not null;

-- Reset the lifetime counter that locked people out (the log above now carries one row each).
update public.users set setup_reminder_count = 0 where coalesce(setup_reminder_count, 0) >= 5;

-- Who is in the audience for a channel, and the verdict for each person.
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
      case p_channel when 'reengage_email' then 3 when 'reengage_push' then 2 else 3 end as gap_days,
      case p_channel when 'setup_email' then 6 else null end as lifetime_cap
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
    where case p_channel
      when 'reengage_email' then u.last_seen_at is null or u.last_seen_at < now() - make_interval(days => p_days)
      when 'reengage_push' then u.notifications_enabled is true and u.notification_token is not null
        and (u.last_seen_at is null or u.last_seen_at < now() - make_interval(days => p_days))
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
      when p_channel = 'reengage_email' and s.since_visit >= 4 and s.last_sent > now() - interval '30 days' then 'paused'
      when s.week_count >= 2 then 'weekly_cap'
      when s.last_sent > now() - make_interval(days => c.gap_days) then 'recent'
      else 'eligible'
    end
  from stat s cross join cfg c;
$$;

-- Decide and (unless dry-running) reserve in one step, so a retried or overlapping run can't send twice.
-- Returns the people to contact plus a count of why everyone else was skipped.
create or replace function public.claim_outreach(p_channel text, p_days int default 1, p_claim boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if p_channel not in ('reengage_email', 'reengage_push', 'setup_email') then
    raise exception 'Unknown channel';
  end if;

  perform pg_advisory_xact_lock(hashtext('outreach_' || p_channel));

  with v as (select * from public.outreach_verdicts(p_channel, p_days)),
  claimed as (
    insert into public.outreach_log (user_id, channel)
    select o_user_id, p_channel from v where o_reason = 'eligible' and p_claim
    returning id, user_id
  )
  select jsonb_build_object(
    'audience', (select count(*) from v),
    'eligible', coalesce((
      select jsonb_agg(jsonb_build_object(
        'log_id', (select c.id from claimed c where c.user_id = v.o_user_id),
        'user_id', v.o_user_id, 'email', v.o_email, 'name', v.o_name, 'token', v.o_token,
        'installed', v.o_installed, 'notifications', v.o_notifications))
      from v where o_reason = 'eligible'), '[]'::jsonb),
    'skipped', coalesce((
      select jsonb_object_agg(o_reason, n)
      from (select o_reason, count(*) n from v where o_reason <> 'eligible' group by o_reason) x), '{}'::jsonb)
  ) into result;

  return result;
end $$;

-- If a send fails after it was reserved, give the slot back so the person isn't penalised.
create or replace function public.release_outreach(p_log_ids bigint[])
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.outreach_log where id = any(p_log_ids);
$$;

-- Edge functions (service role) only. Never callable from the browser.
revoke all on function public.outreach_verdicts(text, int) from public, anon, authenticated;
revoke all on function public.claim_outreach(text, int, boolean) from public, anon, authenticated;
revoke all on function public.release_outreach(bigint[]) from public, anon, authenticated;
grant execute on function public.outreach_verdicts(text, int) to service_role;
grant execute on function public.claim_outreach(text, int, boolean) to service_role;
grant execute on function public.release_outreach(bigint[]) to service_role;
