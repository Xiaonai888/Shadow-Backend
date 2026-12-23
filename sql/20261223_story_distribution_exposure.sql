-- Run before mounting the new endpoint. Separate from existing view counters.
begin;
create table if not exists public.story_distribution_exposure_events (
 event_date date not null,
 actor_key text not null check (length(actor_key) between 1 and 200),
 story_id uuid not null,
 action text not null check (action in ('impression','click')),
 section_key text not null check (section_key = 'you_might_like'),
 primary key (event_date,actor_key,story_id,action)
);
alter table public.story_distribution_exposure_events enable row level security;
revoke all on public.story_distribution_exposure_events from public, anon, authenticated;
grant select, insert, delete on public.story_distribution_exposure_events to service_role;
commit;
-- Retention cleanup and aggregate RPC are separate follow-up migrations.
