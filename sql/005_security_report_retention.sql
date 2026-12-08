-- Apply after 004. Cleanup is an explicit bounded RPC, not a GET side effect or a new cron.
begin;
create table public.shadow_security_report_cleanup_audit (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default clock_timestamp(),
  reports_deleted integer not null check (reports_deleted between 0 and 100),
  resolution_audit_deleted integer not null check (resolution_audit_deleted between 0 and 100),
  cleanup_audit_deleted integer not null check (cleanup_audit_deleted between 0 and 100)
);
create index shadow_sr_cleanup_audit_age_idx on public.shadow_security_report_cleanup_audit (occurred_at,id);
alter table public.shadow_security_report_cleanup_audit enable row level security;
revoke all on public.shadow_security_report_cleanup_audit from public,anon,authenticated,service_role;
grant select on public.shadow_security_report_cleanup_audit to service_role;

-- Intentionally restricted DEFINER RPC rather than granting unrestricted DELETE.
-- Caller schedules once per day; each call deletes at most 100 parent reports
-- (each parent has at most 100 findings via the existing storage contract).
create function public.shadow_cleanup_security_reports_v1(p_limit integer default 25)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n timestamptz := clock_timestamp(); removed integer; resolution_removed integer; audit_removed integer;
begin
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'invalid cleanup limit' using errcode='22023'; end if;
  if not pg_try_advisory_xact_lock(190734281, 1) then return jsonb_build_object('status','busy','reports_deleted',0,'resolution_audit_deleted',0,'cleanup_audit_deleted',0); end if;
  with candidates as (
    select r.id from public.shadow_security_report_runs r
      where r.expires_at<=n and not r.retention_held
      and not exists(select 1 from public.shadow_security_report_findings f where f.report_id=r.id and f.resolution<>'resolved')
      order by r.expires_at,r.id limit p_limit for update of r skip locked
  ), deleted as (
    delete from public.shadow_security_report_runs r using candidates c where r.id=c.id returning r.id
  ) select count(*)::integer into removed from deleted;
  -- Retain resolution evidence while its report is held/open, even beyond one year.
  with candidates as (
    select a.id from public.shadow_security_report_resolution_audit a
      where a.occurred_at<=n-interval '365 days'
      and not exists(select 1 from public.shadow_security_report_runs r where r.id=a.report_id and r.retention_held)
      and not exists(select 1 from public.shadow_security_report_findings f where f.report_id=a.report_id and f.resolution<>'resolved')
      order by a.occurred_at,a.id limit p_limit for update of a skip locked
  ), deleted as (
    delete from public.shadow_security_report_resolution_audit a using candidates c where a.id=c.id returning a.id
  ) select count(*)::integer into resolution_removed from deleted;
  with candidates as (
    select a.id from public.shadow_security_report_cleanup_audit a where a.occurred_at<=n-interval '365 days'
      order by a.occurred_at,a.id limit p_limit for update of a skip locked
  ), deleted as (
    delete from public.shadow_security_report_cleanup_audit a using candidates c where a.id=c.id returning a.id
  ) select count(*)::integer into audit_removed from deleted;
  insert into public.shadow_security_report_cleanup_audit(reports_deleted,resolution_audit_deleted,cleanup_audit_deleted)
    values(removed,resolution_removed,audit_removed);
  return jsonb_build_object('status','completed','reports_deleted',removed,'resolution_audit_deleted',resolution_removed,'cleanup_audit_deleted',audit_removed);
end; $$;
revoke all on function public.shadow_cleanup_security_reports_v1(integer) from public,anon,authenticated,service_role;
grant execute on function public.shadow_cleanup_security_reports_v1(integer) to service_role;
commit;
