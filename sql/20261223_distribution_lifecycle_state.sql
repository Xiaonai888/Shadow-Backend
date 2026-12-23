begin;
create table if not exists public.story_distribution_lifecycle_state (
 story_id uuid primary key,
 state jsonb not null check (jsonb_typeof(state) = 'object'),
 updated_at timestamptz not null default now()
);
alter table public.story_distribution_lifecycle_state enable row level security;
revoke all on public.story_distribution_lifecycle_state from public, anon, authenticated;
grant select, insert, update, delete on public.story_distribution_lifecycle_state to service_role;
commit;
