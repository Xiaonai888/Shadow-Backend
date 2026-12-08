-- Apply after 001-003. Only report-owned objects; no existing guard changes.
-- Backend must authorize the admin, then pass the verified opaque admin ID.
begin;
create table public.shadow_security_report_resolution_audit (
  id uuid primary key default gen_random_uuid(),
  report_id text not null check (report_id ~ '^[a-f0-9]{64}$'),
  finding_id text not null check (finding_id ~ '^[a-f0-9]{64}$'),
  actor_id text not null check (actor_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  previous_state text not null check (previous_state in ('pending','investigating')),
  new_state text not null check (new_state in ('investigating','resolved') and new_state <> previous_state),
  occurred_at timestamptz not null default clock_timestamp()
);
create index shadow_sr_resolution_audit_age_idx on public.shadow_security_report_resolution_audit (occurred_at,id);
create index shadow_sr_resolution_audit_report_idx on public.shadow_security_report_resolution_audit (report_id,occurred_at desc);
alter table public.shadow_security_report_resolution_audit enable row level security;
revoke all on public.shadow_security_report_resolution_audit from public,anon,authenticated,service_role;
grant select on public.shadow_security_report_resolution_audit to service_role;

-- Intentionally SECURITY DEFINER: no broad UPDATE privileges on immutable reports.
-- Fixed queries, empty search_path, service-role-only EXECUTE. Run as trusted migration owner.
create function public.shadow_resolve_security_finding_v1(p_report_id text,p_finding_id text,p_state text,p_actor_id text)
returns text language plpgsql security definer set search_path = '' as $$
declare old_state text; open_findings boolean; t timestamptz := clock_timestamp();
begin
  if p_report_id is null or p_report_id !~ '^[a-f0-9]{64}$'
     or p_finding_id is null or p_finding_id !~ '^[a-f0-9]{64}$'
     or p_state is null or p_state not in ('investigating','resolved')
     or p_actor_id is null or p_actor_id !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'invalid resolution request' using errcode='22023';
  end if;
  -- Consistent parent lock order with cleanup. Keep original scan outcome unchanged.
  perform 1 from public.shadow_security_report_runs where id=p_report_id for update;
  if not found then return 'not_found'; end if;
  select resolution into old_state from public.shadow_security_report_findings
    where id=p_finding_id and report_id=p_report_id for update;
  if not found then return 'not_found'; end if;
  if old_state=p_state then return 'unchanged'; end if;
  if old_state='resolved' then return 'invalid_transition'; end if;
  update public.shadow_security_report_findings set resolution=p_state
    where id=p_finding_id and report_id=p_report_id;
  select exists(select 1 from public.shadow_security_report_findings
    where report_id=p_report_id and resolution<>'resolved') into open_findings;
  update public.shadow_security_report_runs
    set retention_held=open_findings,
        expires_at=case when open_findings then expires_at else greatest(expires_at,t+interval '30 days') end
    where id=p_report_id;
  insert into public.shadow_security_report_resolution_audit(report_id,finding_id,actor_id,previous_state,new_state)
    values(p_report_id,p_finding_id,p_actor_id,old_state,p_state);
  return 'updated';
end; $$;
revoke all on function public.shadow_resolve_security_finding_v1(text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.shadow_resolve_security_finding_v1(text,text,text,text) to service_role;
commit;
