-- Isolated infrastructure history checkpoint. No changes to existing tables.
-- Run as the Supabase project database owner. Safe to rerun.
begin;
create table if not exists public.shadow_infrastructure_diagnostics_checkpoint (
  singleton boolean primary key default true check (singleton = true),
  revision bigint not null default 0 check (revision >= 0 and revision <= 9007199254740991),
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint shadow_infra_checkpoint_payload_check check (
    jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 524288
  )
);
alter table public.shadow_infrastructure_diagnostics_checkpoint enable row level security;
revoke all on table public.shadow_infrastructure_diagnostics_checkpoint from public, anon, authenticated, service_role;
grant select on table public.shadow_infrastructure_diagnostics_checkpoint to service_role;
grant update (revision, payload, updated_at) on table public.shadow_infrastructure_diagnostics_checkpoint to service_role;
insert into public.shadow_infrastructure_diagnostics_checkpoint(singleton) values(true)
on conflict (singleton) do nothing;
commit;
-- The backend updates exactly one row using an expected revision (compare-and-swap).
-- Never expose the table or service-role key to clients. No automatic repair.
