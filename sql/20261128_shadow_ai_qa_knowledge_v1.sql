begin;
create table if not exists public.shadow_ai_qa_versions (
  version integer primary key check (version >= 1),
  entries jsonb not null check (case when jsonb_typeof(entries) = 'array' then jsonb_array_length(entries) <= 500 and octet_length(entries::text) <= 1048576 else false end),
  created_by text not null check (char_length(btrim(created_by)) between 1 and 128),
  created_at timestamptz not null default now(),
  source_version integer references public.shadow_ai_qa_versions(version),
  check (source_version is null or source_version < version)
);
create table if not exists public.shadow_ai_qa_state (
  id smallint primary key check (id = 1),
  active_version integer not null references public.shadow_ai_qa_versions(version)
);
insert into public.shadow_ai_qa_versions(version,entries,created_by)
values (1,'[]'::jsonb,'system') on conflict (version) do nothing;
insert into public.shadow_ai_qa_state(id,active_version)
values (1,1) on conflict (id) do nothing;
alter table public.shadow_ai_qa_versions enable row level security;
alter table public.shadow_ai_qa_state enable row level security;
revoke all on public.shadow_ai_qa_versions,public.shadow_ai_qa_state from public,anon,authenticated,service_role;
grant select on public.shadow_ai_qa_versions,public.shadow_ai_qa_state to service_role;
create or replace function public.shadow_ai_qa_read_v1(p_version integer default null)
returns jsonb language sql stable set search_path=pg_catalog,public as $$
  select jsonb_build_object('version',v.version,'entries',v.entries,'created_at',v.created_at,'source_version',v.source_version)
  from public.shadow_ai_qa_versions v
  where v.version=coalesce(p_version,(select active_version from public.shadow_ai_qa_state where id=1));
$$;
revoke all on function public.shadow_ai_qa_read_v1(integer) from public,anon,authenticated,service_role;
grant execute on function public.shadow_ai_qa_read_v1(integer) to service_role;
commit;
