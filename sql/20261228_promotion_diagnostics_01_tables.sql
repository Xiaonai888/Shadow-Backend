begin;
create table if not exists public.promotion_diagnostics_control (
 id boolean primary key default true check(id), enabled boolean not null default false,
 expires_at timestamptz, overflow bigint not null default 0, overflow_at timestamptz
);
insert into public.promotion_diagnostics_control(id) values(true) on conflict do nothing;
create table if not exists public.promotion_diagnostics_groups (
 key text primary key check(key ~ '^[0-9a-f]{64}$'), occurrences bigint not null check(occurrences>0),
 first_seen timestamptz not null, last_seen timestamptz not null,
 first_event jsonb not null, last_event jsonb not null
);
alter table public.promotion_diagnostics_control enable row level security;
alter table public.promotion_diagnostics_groups enable row level security;
revoke all on public.promotion_diagnostics_control,public.promotion_diagnostics_groups from public,anon,authenticated;
grant select,insert,update,delete on public.promotion_diagnostics_control,public.promotion_diagnostics_groups to service_role;
commit;
