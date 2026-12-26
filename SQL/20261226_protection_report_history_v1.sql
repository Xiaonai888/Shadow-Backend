-- New isolated, service-role-only archive. Do not run until deployment approval.
-- No existing table, guard, policy or scheduler is changed.
begin;
create table if not exists public.protection_report_history_v1 (
  window_start timestamptz not null,
  window_end timestamptz not null,
  writer_id uuid not null,
  payload jsonb not null,
  saved_at timestamptz not null default now(),
  primary key (window_start, writer_id),
  constraint protection_history_aligned_v1 check (
    window_end = window_start + interval '15 minutes'
    and mod(extract(epoch from window_start), 900) = 0
  ),
  constraint protection_history_payload_v1 check (
    jsonb_typeof(payload) = 'object'
    and payload @> '{"version":1}'::jsonb
    and octet_length(payload::text) <= 24576
  )
);
alter table public.protection_report_history_v1 enable row level security;
revoke all on table public.protection_report_history_v1 from public, anon, authenticated, service_role;
grant select, insert, delete on table public.protection_report_history_v1 to service_role;

-- Small bounded cleanup, called by the existing scheduled persistence path.
-- Invoker rights only; fixed retention policy, no caller-supplied table or cutoff.
create or replace function public.prune_protection_report_history_v1()
returns integer
language sql
security invoker
set search_path = pg_catalog, public
as $$
  with expired as (
    select h.window_start, h.writer_id
    from public.protection_report_history_v1 h
    where h.window_start < now() - interval '30 days' - interval '15 minutes'
    order by h.window_start, h.writer_id
    limit 500
  ), removed as (
    delete from public.protection_report_history_v1 h
    using expired e
    where h.window_start = e.window_start and h.writer_id = e.writer_id
    returning 1
  )
  select count(*)::integer from removed;
$$;
revoke all on function public.prune_protection_report_history_v1() from public, anon, authenticated, service_role;
grant execute on function public.prune_protection_report_history_v1() to service_role;
commit;
