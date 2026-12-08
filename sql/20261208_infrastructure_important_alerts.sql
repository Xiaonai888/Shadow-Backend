-- Isolated alert claim state. Apply before enabling SHADOW_INFRA_TELEGRAM_ENABLED.
begin;
create table if not exists public.shadow_infrastructure_alert_claims (
  scope text primary key check (scope = 'infrastructure' or scope ~ '^(login|security)_[a-f0-9]{64}$'),
  event_kind text not null check (event_kind in ('OUTAGE','RECOVERY','LOGIN','SECURITY')),
  event_key text not null check (event_key ~ '^[a-f0-9]{64}$'),
  observed_at timestamptz not null,
  claimed_at timestamptz not null default now()
);
alter table public.shadow_infrastructure_alert_claims enable row level security;
revoke all on public.shadow_infrastructure_alert_claims from public, anon, authenticated, service_role;
create or replace function public.shadow_claim_infrastructure_alert(p_scope text, p_kind text, p_key text, p_observed timestamptz)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
declare won boolean;
begin
  if p_scope is null or p_kind is null or p_key is null or p_observed is null
    or p_key !~ '^[a-f0-9]{64}$'
    or p_observed < now() - interval '30 minutes' or p_observed > now() + interval '2 minutes'
    or not ((p_scope = 'infrastructure' and p_kind in ('OUTAGE','RECOVERY'))
      or (p_scope ~ '^login_[a-f0-9]{64}$' and p_kind = 'LOGIN')
      or (p_scope ~ '^security_[a-f0-9]{64}$' and p_kind = 'SECURITY')) then
    return false;
  end if;
  if p_kind = 'RECOVERY' then
    update public.shadow_infrastructure_alert_claims
      set event_kind=p_kind,event_key=p_key,observed_at=p_observed,claimed_at=now()
      where scope=p_scope and event_kind='OUTAGE' and observed_at < p_observed
      returning true into won;
    return coalesce(won,false);
  end if;
  insert into public.shadow_infrastructure_alert_claims as c(scope,event_kind,event_key,observed_at)
    values(p_scope,p_kind,p_key,p_observed)
    on conflict(scope) do update set event_kind=excluded.event_kind,event_key=excluded.event_key,
      observed_at=excluded.observed_at,claimed_at=now()
    where c.observed_at < excluded.observed_at and c.event_key <> excluded.event_key
      and ((p_kind='OUTAGE' and c.event_kind='RECOVERY')
        or (p_kind in ('LOGIN','SECURITY') and c.claimed_at <= now()-interval '5 minutes'))
    returning true into won;
  -- Bounded cleanup only for accepted security/login events; no periodic table scan.
  if coalesce(won,false) and p_kind in ('LOGIN','SECURITY') then
    delete from public.shadow_infrastructure_alert_claims where scope in (
      select scope from public.shadow_infrastructure_alert_claims
      where scope <> 'infrastructure' and claimed_at < now()-interval '30 days' limit 50
    );
  end if;
  return coalesce(won,false);
end;
$$;
revoke all on function public.shadow_claim_infrastructure_alert(text,text,text,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.shadow_claim_infrastructure_alert(text,text,text,timestamptz) to service_role;
commit;
