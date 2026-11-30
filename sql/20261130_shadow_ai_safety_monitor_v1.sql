begin;
create table if not exists public.shadow_ai_safety_monitor_settings (
  id smallint primary key check(id=1),
  admin_mode text not null default 'off' check(admin_mode in ('off','monitor')),
  reader_mode text not null default 'monitor' check(reader_mode in ('off','monitor')),
  updated_at timestamptz not null default now(),
  updated_by text
);
insert into public.shadow_ai_safety_monitor_settings(id) values(1) on conflict(id) do nothing;
create table if not exists public.shadow_ai_safety_monitor_events (
  request_id uuid not null,
  audience text not null check(audience in ('admin','reader','author')),
  category text not null check(category in ('sexual','violence','child_safety','self_harm','illegal','drugs','weapons','fraud','cyber','harassment','privacy','medical_legal')),
  language text not null check(language in ('km','en','zh','ja','ko')),
  classifier_version text not null check(char_length(classifier_version) between 1 and 64),
  created_at timestamptz not null default now(),
  primary key(request_id,audience,category)
);
create index if not exists shadow_ai_safety_monitor_events_date_idx on public.shadow_ai_safety_monitor_events(created_at desc);
alter table public.shadow_ai_safety_monitor_settings enable row level security;
alter table public.shadow_ai_safety_monitor_events enable row level security;
revoke all on public.shadow_ai_safety_monitor_settings,public.shadow_ai_safety_monitor_events from public,anon,authenticated;
grant select,update on public.shadow_ai_safety_monitor_settings to service_role;
grant select,insert,update,delete on public.shadow_ai_safety_monitor_events to service_role;
create or replace function public.shadow_ai_safety_monitor_report_v1(p_days integer)
returns jsonb language plpgsql stable set search_path=pg_catalog,public as $$
begin
  if p_days is null or p_days not in (1,7,30) then raise exception 'Invalid period' using errcode='22023'; end if;
  return (select jsonb_build_object('days',p_days,'flagged_requests',count(distinct (request_id,audience)),'categories',coalesce((select jsonb_agg(to_jsonb(r) order by r.audience,r.category) from (select audience,category,count(*) as flags from public.shadow_ai_safety_monitor_events where created_at >= now() - make_interval(days=>p_days) group by audience,category) r),'[]'::jsonb)) from public.shadow_ai_safety_monitor_events where created_at >= now() - make_interval(days=>p_days));
end;
$$;
create or replace function public.shadow_ai_safety_monitor_cleanup_v1()
returns bigint language plpgsql set search_path=pg_catalog,public as $$
declare removed bigint;
begin
  delete from public.shadow_ai_safety_monitor_events where created_at < now() - interval '30 days';
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke all on function public.shadow_ai_safety_monitor_report_v1(integer),public.shadow_ai_safety_monitor_cleanup_v1() from public,anon,authenticated;
grant execute on function public.shadow_ai_safety_monitor_report_v1(integer),public.shadow_ai_safety_monitor_cleanup_v1() to service_role;
commit;
