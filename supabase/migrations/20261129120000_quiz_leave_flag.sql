-- Leaving the app during a "Test me" check (word or fact) ends that attempt and locks the item for
-- 10 minutes. Applied to production; this file is the record.
alter table public.quiz_sessions add column if not exists flagged_at timestamptz;
alter table public.quiz_sessions add column if not exists flag_reason text;

create or replace function public._leave_lock_seconds() returns integer
language sql immutable as $$ select 600 $$;

create or replace function public.flag_quiz_leave(p_session uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  s public.quiz_sessions%rowtype;
  v_secs int := public._leave_lock_seconds();
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select * into s from public.quiz_sessions where id = p_session and user_id = uid for update;
  if not found then raise exception 'Quiz not found'; end if;

  if s.kind <> 'learn' or s.finished_at is not null or s.expires_at <= now() then
    return jsonb_build_object('flagged', false);
  end if;

  update public.quiz_sessions
     set finished_at = now(), passed = false, flagged_at = now(), flag_reason = 'left_app'
   where id = s.id;

  if s.fact_id is not null then
    insert into public.fact_check_cooldowns (user_id, fact_id, retry_available_at, fail_count)
      values (uid, s.fact_id, now() + make_interval(secs => v_secs), 0)
    on conflict (user_id, fact_id) do update
      set retry_available_at = greatest(public.fact_check_cooldowns.retry_available_at, excluded.retry_available_at),
          updated_at = now();
  elsif s.word_id is not null then
    insert into public.word_check_cooldowns (user_id, word_id, retry_available_at, fail_count)
      values (uid, s.word_id, now() + make_interval(secs => v_secs), 0)
    on conflict (user_id, word_id) do update
      set retry_available_at = greatest(public.word_check_cooldowns.retry_available_at, excluded.retry_available_at),
          updated_at = now();
  end if;

  return jsonb_build_object('flagged', true, 'retry_seconds', v_secs);
end $$;

revoke all on function public.flag_quiz_leave(uuid) from public, anon;
grant execute on function public.flag_quiz_leave(uuid) to authenticated;
