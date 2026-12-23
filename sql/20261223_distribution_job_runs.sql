begin;
create table if not exists public.story_distribution_job_runs (
 event_date date primary key,
 lease_token uuid not null,
 lease_until timestamptz not null,
 completed_at timestamptz,
 result jsonb
);
alter table public.story_distribution_job_runs enable row level security;
revoke all on public.story_distribution_job_runs from public,anon,authenticated;
grant select,insert,update,delete on public.story_distribution_job_runs to service_role;
commit;
