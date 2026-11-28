-- Reminder-email opt-out + what the send functions need to vary their wording.
-- (Already applied to production via the dashboard tooling; this file is the record.)
--
--   users.email_unsubscribed_at   set when someone uses the unsubscribe link; excluded from the two
--                                 reminder-email channels (re-engagement + setup). Prize / account emails are separate.
--   users.unsubscribe_token       random per-person id used in the link (readable only by that person under RLS)
--   set_email_unsubscribed()      called by the `unsubscribe` edge function (service role only)
--   claim_outreach()              now also returns prior_sends (to rotate the wording) and the opt-out token
--
-- See the function bodies in the production database; outreach_verdicts() gained one rule:
--   unsubscribed people get reason 'unsubscribed' on the email channels.
alter table public.users add column if not exists email_unsubscribed_at timestamptz;
alter table public.users add column if not exists unsubscribe_token uuid not null default gen_random_uuid();
create unique index if not exists users_unsubscribe_token_key on public.users (unsubscribe_token);

create or replace function public.set_email_unsubscribed(p_token uuid, p_unsubscribed boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  update public.users
     set email_unsubscribed_at = case when p_unsubscribed then coalesce(email_unsubscribed_at, now()) else null end
   where unsubscribe_token = p_token;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.set_email_unsubscribed(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_email_unsubscribed(uuid, boolean) to service_role;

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
      u.id, u.last_seen_at, u.installed, u.notifications_enabled, u.notification_token, u.email_unsubscribed_at,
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
      when p_channel <> 'reengage_push' and s.email_unsubscribed_at is not null then 'unsubscribed'
      when p_channel <> 'reengage_push' and s.email is null then 'no_contact'
      when s.week_count >= c.week_cap then 'weekly_cap'
      when s.last_sent > now() - make_interval(days => c.gap_days) then 'recent'
      else 'eligible'
    end
  from stat s cross join cfg c;
$$;
revoke all on function public.outreach_verdicts(text, int) from public, anon, authenticated;
grant execute on function public.outreach_verdicts(text, int) to service_role;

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
        'installed', v.o_installed, 'notifications', v.o_notifications,
        'prior_sends', (select count(*) from public.outreach_log l where l.user_id = v.o_user_id and l.channel = p_channel and l.id not in (select id from claimed)),
        'unsubscribe_token', (select u.unsubscribe_token from public.users u where u.id = v.o_user_id)))
      from v where o_reason = 'eligible'), '[]'::jsonb),
    'skipped', coalesce((
      select jsonb_object_agg(o_reason, n)
      from (select o_reason, count(*) n from v where o_reason <> 'eligible' group by o_reason) x), '{}'::jsonb)
  ) into result;

  return result;
end $$;
revoke all on function public.claim_outreach(text, int, boolean) from public, anon, authenticated;
grant execute on function public.claim_outreach(text, int, boolean) to service_role;
