-- Apply after 005. Durable export audit only; no file bytes, paths, tokens, or raw log data.
-- File generation and 24-hour temporary-file expiry belong to the bounded Backend job service.
begin;
create table public.shadow_security_report_export_audit (
  id uuid primary key,
  job_id text not null check (job_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  actor_id text not null check (actor_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  format text not null check (format in ('xlsx','zip')),
  action text not null check (action in ('requested','running','deferred','ready','failed','downloaded','expired')),
  size_bytes integer check (size_bytes between 1 and 33554432),
  occurred_at timestamptz not null default clock_timestamp(),
  check (action not in ('ready','downloaded') or size_bytes is not null)
);
create index shadow_sr_export_audit_age_idx on public.shadow_security_report_export_audit (occurred_at,id);
create index shadow_sr_export_audit_actor_idx on public.shadow_security_report_export_audit (actor_id,occurred_at desc,id desc);
create index shadow_sr_export_audit_job_idx on public.shadow_security_report_export_audit (job_id,occurred_at desc,id desc);
alter table public.shadow_security_report_export_audit enable row level security;
revoke all on public.shadow_security_report_export_audit from public,anon,authenticated,service_role;
grant select on public.shadow_security_report_export_audit to service_role;

-- Trusted Backend provides a stable event UUID for idempotent retries.
create function public.shadow_record_security_export_audit_v1(p_id uuid,p_job_id text,p_actor_id text,p_format text,p_action text,p_size_bytes integer default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare inserted uuid;
begin
  insert into public.shadow_security_report_export_audit(id,job_id,actor_id,format,action,size_bytes)
    values(p_id,p_job_id,p_actor_id,p_format,p_action,p_size_bytes)
    on conflict(id) do nothing returning id into inserted;
  return inserted is not null;
end; $$;
create function public.shadow_cleanup_security_export_audit_v1(p_limit integer default 25)
returns integer language plpgsql security definer set search_path = '' as $$
declare removed integer;
begin
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'invalid cleanup limit' using errcode='22023'; end if;
  if not pg_try_advisory_xact_lock(190734281, 2) then return 0; end if;
  with candidates as (
    select a.id from public.shadow_security_report_export_audit a where a.occurred_at<=clock_timestamp()-interval '365 days'
      order by a.occurred_at,a.id limit p_limit for update of a skip locked
  ), deleted as (
    delete from public.shadow_security_report_export_audit a using candidates c where a.id=c.id returning a.id
  ) select count(*)::integer into removed from deleted;
  return removed;
end; $$;
revoke all on function public.shadow_record_security_export_audit_v1(uuid,text,text,text,text,integer) from public,anon,authenticated,service_role;
revoke all on function public.shadow_cleanup_security_export_audit_v1(integer) from public,anon,authenticated,service_role;
grant execute on function public.shadow_record_security_export_audit_v1(uuid,text,text,text,text,integer) to service_role;
grant execute on function public.shadow_cleanup_security_export_audit_v1(integer) to service_role;
commit;
