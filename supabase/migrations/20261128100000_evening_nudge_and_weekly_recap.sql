-- Evening nudge + weekly recap email.
--
-- Settings > "Evening nudge" and "Weekly recap email" were saved but nothing read them. These two
-- functions pick who should be messaged right now, in each user's OWN timezone, and claim them in
-- the same statement so a retry or overlapping run can never message anyone twice. The edge
-- functions send-evening-nudge / send-weekly-recap do the actual sending.
--
-- This migration only adds columns and functions. Nothing is scheduled here, so applying it
-- messages nobody. Scheduling lives in supabase/manual/schedule_nudge_and_recap.sql.

alter table public.user_preferences
  add column if not exists evening_nudge_sent_on date,
  add column if not exists weekly_recap_sent_on date;

-- ───────────────────────── evening nudge ─────────────────────────
-- Who: nudge switched on, push enabled with a token, local time 20:00-21:59, and nothing done today
-- (no streak activity, no completed quiz, no XP earned since local midnight). A missed hourly run
-- is caught by the second hour of the window.
-- p_claim = false is a dry run: returns the list without marking anyone.
create or replace function public.claim_evening_nudges(
  p_claim boolean default true,
  p_now timestamptz default now()
)
returns table (o_user_id uuid, o_token jsonb, o_streak int, o_name text)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with cand as (
    select up.user_id as uid,
           u.notification_token as tok,
           u.current_streak as streak,
           u.full_name as fname,
           tz.name as tzname,
           (p_now at time zone tz.name)::date as local_date
    from public.user_preferences up
    join public.users u on u.id = up.user_id
    cross join lateral (
      -- A missing or invalid timezone falls back to Lagos instead of failing the whole run.
      select coalesce((select n.name from pg_timezone_names n where n.name = up.timezone), 'Africa/Lagos') as name
    ) tz
    where up.evening_nudge
      and u.notifications_enabled
      and u.notification_token is not null
      and extract(hour from (p_now at time zone tz.name)) in (20, 21)
      and up.evening_nudge_sent_on is distinct from (p_now at time zone tz.name)::date
      and u.last_active_date is distinct from (p_now at time zone tz.name)::date
      and not exists (
        select 1 from public.user_activity_log l
        where l.user_id = up.user_id
          and l.activity_date = (p_now at time zone tz.name)::date
          and l.quiz_completed
      )
      and not exists (
        select 1 from public.xp_events e
        where e.user_id = up.user_id
          and e.amount > 0
          and e.created_at >= (((p_now at time zone tz.name)::date)::timestamp at time zone tz.name)
      )
  ),
  claimed as (
    update public.user_preferences up
       set evening_nudge_sent_on = cand.local_date
      from cand
     where p_claim and up.user_id = cand.uid
    returning up.user_id as cid
  )
  select cand.uid, cand.tok, cand.streak, cand.fname
  from cand
  where not p_claim or cand.uid in (select cid from claimed);
end $$;

-- ───────────────────────── weekly recap ─────────────────────────
-- Who: recap switched on, local time Monday 09:00-10:59. Stats cover the 7 days that just ended
-- (last Monday through Sunday, local).
create or replace function public.claim_weekly_recaps(
  p_claim boolean default true,
  p_now timestamptz default now()
)
returns table (
  o_user_id uuid, o_email text, o_name text,
  o_days_active int, o_xp int, o_quizzes int, o_perfect int,
  o_streak int, o_goal int
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with cand as (
    select up.user_id as uid,
           u.email as email,
           u.full_name as fname,
           u.current_streak as streak,
           up.weekly_goal as goal,
           tz.name as tzname,
           (p_now at time zone tz.name)::date as local_date
    from public.user_preferences up
    join public.users u on u.id = up.user_id
    cross join lateral (
      select coalesce((select n.name from pg_timezone_names n where n.name = up.timezone), 'Africa/Lagos') as name
    ) tz
    where up.weekly_recap_email
      and u.email is not null
      and extract(isodow from (p_now at time zone tz.name)) = 1
      and extract(hour from (p_now at time zone tz.name)) in (9, 10)
      and up.weekly_recap_sent_on is distinct from (p_now at time zone tz.name)::date
  ),
  claimed as (
    update public.user_preferences up
       set weekly_recap_sent_on = cand.local_date
      from cand
     where p_claim and up.user_id = cand.uid
    returning up.user_id as cid
  ),
  picked as (
    select cand.* from cand
    where not p_claim or cand.uid in (select cid from claimed)
  )
  select
    p.uid, p.email, p.fname,
    (
      select count(*)::int from (
        select (e.created_at at time zone p.tzname)::date as d
          from public.xp_events e
         where e.user_id = p.uid and e.amount > 0
           and e.created_at >= ((p.local_date - 7)::timestamp at time zone p.tzname)
           and e.created_at <  (p.local_date::timestamp at time zone p.tzname)
        union
        select l.activity_date
          from public.user_activity_log l
         where l.user_id = p.uid
           and l.activity_date >= p.local_date - 7 and l.activity_date < p.local_date
      ) days
    ),
    coalesce((
      select sum(e.amount)::int from public.xp_events e
       where e.user_id = p.uid and e.amount > 0
         and e.created_at >= ((p.local_date - 7)::timestamp at time zone p.tzname)
         and e.created_at <  (p.local_date::timestamp at time zone p.tzname)
    ), 0),
    (
      select count(*)::int from public.user_activity_log l
       where l.user_id = p.uid and l.quiz_completed
         and l.activity_date >= p.local_date - 7 and l.activity_date < p.local_date
    ),
    (
      select count(*)::int from public.user_activity_log l
       where l.user_id = p.uid and l.quiz_perfect
         and l.activity_date >= p.local_date - 7 and l.activity_date < p.local_date
    ),
    p.streak, p.goal
  from picked p;
end $$;

-- ───────────────────────── cron secret ─────────────────────────
-- The two send-* functions refuse to run unless the caller presents this secret, so a stranger who
-- finds the function URL cannot trigger sends. The value is generated here, lives only in Vault, and
-- is compared inside the database: it never appears in code, git, a dashboard or a chat.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron_secret', 'Shared secret for send-evening-nudge / send-weekly-recap cron calls');
  end if;
end $$;

create or replace function public.check_cron_secret(p_secret text)
returns boolean
language sql
security definer
set search_path = public, vault
stable
as $$
  select p_secret is not null
     and exists (select 1 from vault.decrypted_secrets where name = 'cron_secret' and decrypted_secret = p_secret);
$$;

-- Server-only: these list other users' emails and push tokens.
revoke all on function public.check_cron_secret(text) from public, anon, authenticated;
grant execute on function public.check_cron_secret(text) to service_role;
revoke all on function public.claim_evening_nudges(boolean, timestamptz) from public, anon, authenticated;
revoke all on function public.claim_weekly_recaps(boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_evening_nudges(boolean, timestamptz) to service_role;
grant execute on function public.claim_weekly_recaps(boolean, timestamptz) to service_role;
