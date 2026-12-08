-- Apply only after 001. No change to existing guards or business tables.
begin;
create table public.shadow_security_report_schedule (
  task text primary key check (task = 'daily_scan'),
  local_day date not null,
  due_at timestamptz not null,
  lease_token uuid not null,
  lease_until timestamptz not null,
  completed_at timestamptz
);
alter table public.shadow_security_report_schedule enable row level security;
revoke all on public.shadow_security_report_schedule from public, anon, authenticated, service_role;
grant select, insert, update on public.shadow_security_report_schedule to service_role;

create function public.shadow_claim_security_daily_scan_v1(p_day date, p_due timestamptz, p_token uuid)
returns text language plpgsql security invoker set search_path = '' as $$
declare n timestamptz := clock_timestamp(); claimed text;
begin
  if p_day is null or p_due is null or p_token is null or p_day <> (n at time zone 'Asia/Phnom_Penh')::date
     or (p_due at time zone 'Asia/Phnom_Penh')::date <> p_day or p_due > n then
    raise exception 'invalid daily scan slot';
  end if;
  insert into public.shadow_security_report_schedule as s (task,local_day,due_at,lease_token,lease_until)
    values ('daily_scan',p_day,p_due,p_token,n + interval '10 minutes')
    on conflict (task) do update set local_day=excluded.local_day,due_at=excluded.due_at,
      lease_token=excluded.lease_token,lease_until=excluded.lease_until,completed_at=null
    where s.local_day <= p_day and (s.completed_at is not null or s.lease_until <= n)
      and not (s.local_day = p_day and s.completed_at is not null)
    returning task into claimed;
  if claimed is not null then return 'claimed'; end if;
  if exists (select 1 from public.shadow_security_report_schedule where task='daily_scan' and local_day=p_day and completed_at is not null) then return 'completed'; end if;
  return 'busy';
end; $$;

-- Fencing: a stale worker cannot complete a newer lease. Report + completion are atomic.
create function public.shadow_finish_security_daily_scan_v1(p_day date,p_token uuid,p_report jsonb,p_findings jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare due timestamptz;
begin
  select due_at into due from public.shadow_security_report_schedule
    where task='daily_scan' and local_day=p_day and lease_token=p_token
      and completed_at is null and lease_until > clock_timestamp() for update;
  if not found then return false; end if;
  if p_report->>'type' is distinct from 'daily_scan' or p_report->>'source' is distinct from 'security_supervisor'
    or (p_report->>'started_at')::timestamptz < due then raise exception 'invalid scheduled report'; end if;
  perform public.shadow_store_security_report_v1(p_report,p_findings);
  update public.shadow_security_report_schedule set completed_at=clock_timestamp()
    where task='daily_scan' and local_day=p_day and lease_token=p_token;
  return true;
end; $$;
revoke all on function public.shadow_claim_security_daily_scan_v1(date,timestamptz,uuid) from public, anon, authenticated, service_role;
revoke all on function public.shadow_finish_security_daily_scan_v1(date,uuid,jsonb,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.shadow_claim_security_daily_scan_v1(date,timestamptz,uuid) to service_role;
grant execute on function public.shadow_finish_security_daily_scan_v1(date,uuid,jsonb,jsonb) to service_role;
commit;
