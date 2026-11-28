-- One source of truth for "what is due for review".
--
-- The Pouch screen used to count every saved item whose due_at had passed, but start_quiz('review')
-- only serves words that were in one of the user's daily plans, and facts that are also quiz-ready.
-- So the screen could say "8 ready to review" while a review had nothing to ask. This function uses
-- exactly the same rules as start_quiz('review'), so the screen can only promise what a review serves.
--
-- If you change who start_quiz('review') picks, change this function in the same migration.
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
    -- Due right now, in the order a review would take them.
    'due_word_ids', coalesce((select jsonb_agg(p.word_id order by p.due_at nulls first, p.first_seen_at) from public.user_word_progress p
      where p.user_id = uid and p.saved and (p.due_at is null or p.due_at <= now())
        and exists (select 1 from public.daily_plans d where d.user_id = uid and p.word_id = any(d.word_ids))), '[]'::jsonb),
    'due_fact_ids', coalesce((select jsonb_agg(p.fact_id order by p.due_at nulls first, p.seen_at) from public.user_fact_progress p
      where p.user_id = uid and p.saved and (p.due_at is null or p.due_at <= now())
        and (exists (select 1 from public.daily_plans d where d.user_id = uid and d.fact_id = p.fact_id)
             or exists (select 1 from public.daily_fact_sets fs where fs.user_id = uid and p.fact_id = any(fs.fact_ids)))
        and public._fact_testable(p.fact_id)), '[]'::jsonb),
    -- Saved items a review can ever ask about, due or not.
    'reviewable_word_ids', coalesce((select jsonb_agg(p.word_id) from public.user_word_progress p
      where p.user_id = uid and p.saved and exists (select 1 from public.daily_plans d where d.user_id = uid and p.word_id = any(d.word_ids))), '[]'::jsonb),
    'reviewable_fact_ids', coalesce((select jsonb_agg(p.fact_id) from public.user_fact_progress p
      where p.user_id = uid and p.saved
        and (exists (select 1 from public.daily_plans d where d.user_id = uid and d.fact_id = p.fact_id)
             or exists (select 1 from public.daily_fact_sets fs where fs.user_id = uid and p.fact_id = any(fs.fact_ids)))
        and public._fact_testable(p.fact_id)), '[]'::jsonb),
    -- When the next reviewable item comes due (null if nothing is scheduled).
    'next_due_at', (select min(t) from (
        select p.due_at t from public.user_word_progress p where p.user_id = uid and p.saved and p.due_at > now()
          and exists (select 1 from public.daily_plans d where d.user_id = uid and p.word_id = any(d.word_ids))
        union all
        select p.due_at from public.user_fact_progress p where p.user_id = uid and p.saved and p.due_at > now()
          and (exists (select 1 from public.daily_plans d where d.user_id = uid and d.fact_id = p.fact_id)
               or exists (select 1 from public.daily_fact_sets fs where fs.user_id = uid and p.fact_id = any(fs.fact_ids)))
          and public._fact_testable(p.fact_id)) x)
  );
end $$;

revoke all on function public.get_review_overview() from public, anon;
grant execute on function public.get_review_overview() to authenticated;
