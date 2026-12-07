-- New isolated storage. Review and apply once via Supabase SQL Editor before enabling any writer.
-- No existing tables, guards, or scheduled jobs are modified.
begin;
create table public.shadow_security_report_runs (
  id text primary key check (id ~ '^[a-f0-9]{64}$'),
  title text not null check (char_length(title) between 1 and 120),
  type text not null check (type in ('guard_health','security_event','daily_scan','weekly_scan','targeted_scan','change_scan','monthly_summary')),
  source text not null check (char_length(source) between 1 and 80),
  status text not null check (status in ('healthy','passed','completed','warning','critical','failed','partial','skipped','deferred','unknown')),
  started_at timestamptz not null,
  finished_at timestamptz not null check (finished_at >= started_at),
  findings_count integer not null check (findings_count between 0 and 100),
  summary text not null check (char_length(summary) <= 1000),
  expires_at timestamptz not null check (expires_at >= finished_at),
  retention_held boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.shadow_security_report_findings (
  id text primary key check (id ~ '^[a-f0-9]{64}$'),
  report_id text not null references public.shadow_security_report_runs(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  severity text not null check (severity in ('warning','critical')),
  source text not null check (char_length(source) between 1 and 100),
  resolution text not null default 'pending' check (resolution in ('pending','investigating','resolved')),
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null check (last_seen_at >= first_seen_at),
  occurrences integer not null check (occurrences > 0),
  description text not null check (char_length(description) <= 1000),
  recommended_action text not null check (char_length(recommended_action) <= 1000)
);
create index shadow_sr_runs_history_idx on public.shadow_security_report_runs (finished_at desc,id desc);
create index shadow_sr_runs_status_idx on public.shadow_security_report_runs (status,finished_at desc,id desc);
create index shadow_sr_runs_expiry_idx on public.shadow_security_report_runs (expires_at,id) where not retention_held;
create index shadow_sr_runs_scan_idx on public.shadow_security_report_runs (finished_at desc) where type in ('daily_scan','weekly_scan','targeted_scan','change_scan') and status in ('passed','completed','warning','critical');
create index shadow_sr_findings_report_idx on public.shadow_security_report_findings (report_id,id);
create index shadow_sr_findings_open_idx on public.shadow_security_report_findings (severity,id) where resolution <> 'resolved';
alter table public.shadow_security_report_runs enable row level security;
alter table public.shadow_security_report_findings enable row level security;
revoke all on public.shadow_security_report_runs, public.shadow_security_report_findings from public, anon, authenticated, service_role;
grant select, insert on public.shadow_security_report_runs, public.shadow_security_report_findings to service_role;
-- SECURITY INVOKER: only trusted Backend service_role can execute; no privilege escalation.
-- Atomic report + findings, first successful write wins. Failed insert rolls back entirely.
create function public.shadow_store_security_report_v1(p_report jsonb, p_findings jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare inserted_id text;
begin
  if jsonb_typeof(p_report) is distinct from 'object' or jsonb_typeof(p_findings) is distinct from 'array' then
    raise exception 'invalid report shape';
  end if;
  if jsonb_array_length(p_findings) > 100 or jsonb_array_length(p_findings) is distinct from (p_report->>'findings_count')::integer then
    raise exception 'invalid finding count';
  end if;
  if jsonb_array_length(p_findings) > 0 and (p_report->>'retention_held')::boolean is distinct from true then
    raise exception 'findings require retention hold';
  end if;
  insert into public.shadow_security_report_runs (id,title,type,source,status,started_at,finished_at,findings_count,summary,expires_at,retention_held)
  values (p_report->>'id',p_report->>'title',p_report->>'type',p_report->>'source',p_report->>'status',(p_report->>'started_at')::timestamptz,(p_report->>'finished_at')::timestamptz,(p_report->>'findings_count')::integer,p_report->>'summary',(p_report->>'expires_at')::timestamptz,(p_report->>'retention_held')::boolean)
  on conflict (id) do nothing returning id into inserted_id;
  if inserted_id is null then return false; end if;
  insert into public.shadow_security_report_findings (id,report_id,title,severity,source,resolution,first_seen_at,last_seen_at,occurrences,description,recommended_action)
  select f.id,inserted_id,f.title,f.severity,f.source,'pending',f.first_seen_at,f.last_seen_at,f.occurrences,f.description,f.recommended_action
  from jsonb_to_recordset(p_findings) as f(id text,title text,severity text,source text,first_seen_at timestamptz,last_seen_at timestamptz,occurrences integer,description text,recommended_action text);
  return true;
end;
$$;
revoke all on function public.shadow_store_security_report_v1(jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.shadow_store_security_report_v1(jsonb,jsonb) to service_role;
commit;
