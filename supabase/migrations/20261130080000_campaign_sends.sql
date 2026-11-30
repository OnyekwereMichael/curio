-- One row per (campaign, user) so a one-off announcement email can never reach the same person twice,
-- even if the admin button is clicked again or the scheduled job and a manual send overlap.
create table if not exists public.campaign_sends (
  campaign   text        not null,
  user_id    uuid        not null,
  email      text        not null,
  sent_at    timestamptz not null default now(),
  primary key (campaign, user_id)
);
alter table public.campaign_sends enable row level security;
revoke all on public.campaign_sends from anon, authenticated;
-- No policies on purpose: only the service role (edge functions) reads or writes it.
