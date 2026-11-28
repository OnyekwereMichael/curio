-- Review now includes ANY saved word (and any saved, quiz-ready fact), not only ones that were once
-- in a daily plan.
--
-- Why: the daily plan prefers words the user has never touched, and saving a word creates a progress
-- row, so a word saved from the dictionary or a list was never picked for a plan and could never be
-- reviewed. It sat on the Pouch screen as "saved" forever.
--
-- start_quiz is large, so its review branch is rewritten in place (and the change is checked) instead
-- of re-typing the whole function.
do $$
declare
  d text := pg_get_functiondef('public.start_quiz'::regproc);
  n text;
begin
  -- Words: drop the "was in a daily plan" requirement from the review picker only.
  n := regexp_replace(
    d,
    'and exists \(select 1 from public\.daily_plans d where d\.user_id = uid and p\.word_id = any\(d\.word_ids\)\)\s+order by p\.due_at nulls first, p\.first_seen_at limit 8',
    'order by p.due_at nulls first, p.first_seen_at limit 8'
  );
  if n = d then raise exception 'start_quiz review word picker not found; nothing changed'; end if;
  d := n;

  -- Facts: drop the "in today's plan or fact set" requirement; the quiz-ready check stays.
  n := regexp_replace(
    d,
    'and \(exists \(select 1 from public\.daily_plans d where d\.user_id = uid and d\.fact_id = p\.fact_id\)\s+or exists \(select 1 from public\.daily_fact_sets fs where fs\.user_id = uid and p\.fact_id = any\(fs\.fact_ids\)\)\)\s+and public\._fact_testable',
    'and public._fact_testable'
  );
  if n = d then raise exception 'start_quiz review fact picker not found; nothing changed'; end if;

  execute n;
end $$;

-- Keep the screen's numbers identical to what a review serves.
create or replace function public.get_review_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Not signed in'; end if;
  return jsonb_build_object(
    'due_word_ids', coalesce((select jsonb_agg(p.word_id order by p.due_at nulls first, p.first_seen_at) from public.user_word_progress p
      where p.user_id = uid and p.saved and (p.due_at is null or p.due_at <= now())), '[]'::jsonb),
    'due_fact_ids', coalesce((select jsonb_agg(p.fact_id order by p.due_at nulls first, p.seen_at) from public.user_fact_progress p
      where p.user_id = uid and p.saved and (p.due_at is null or p.due_at <= now())
        and public._fact_testable(p.fact_id)), '[]'::jsonb),
    'reviewable_word_ids', coalesce((select jsonb_agg(p.word_id) from public.user_word_progress p
      where p.user_id = uid and p.saved), '[]'::jsonb),
    'reviewable_fact_ids', coalesce((select jsonb_agg(p.fact_id) from public.user_fact_progress p
      where p.user_id = uid and p.saved and public._fact_testable(p.fact_id)), '[]'::jsonb),
    'next_due_at', (select min(t) from (
        select p.due_at t from public.user_word_progress p where p.user_id = uid and p.saved and p.due_at > now()
        union all
        select p.due_at from public.user_fact_progress p where p.user_id = uid and p.saved and p.due_at > now()
          and public._fact_testable(p.fact_id)) x)
  );
end $$;
