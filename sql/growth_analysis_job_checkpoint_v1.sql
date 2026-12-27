begin;
create table if not exists public.shadow_growth_job_checkpoint (
 run_day date primary key, token uuid not null, status text not null check(status in ('running','observed','partial','failed')), started_at timestamptz not null default now(), finished_at timestamptz
);
alter table public.shadow_growth_job_checkpoint enable row level security;
revoke all on public.shadow_growth_job_checkpoint from public, anon, authenticated, service_role;
create or replace function public.claim_shadow_growth_job_v1(p_day date,p_token uuid) returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
 if p_day is distinct from (now() at time zone 'Asia/Phnom_Penh')::date or p_token is null then raise exception 'invalid growth job claim'; end if;
 insert into public.shadow_growth_job_checkpoint(run_day,token,status) values(p_day,p_token,'running') on conflict(run_day) do nothing;
 return found;
end; $$;
create or replace function public.finish_shadow_growth_job_v1(p_day date,p_token uuid,p_status text) returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
 if p_status is null or p_status not in ('observed','partial','failed') then raise exception 'invalid growth job status'; end if;
 update public.shadow_growth_job_checkpoint set status=p_status,finished_at=now() where run_day=p_day and token=p_token and status='running';
 return found;
end; $$;
revoke all on function public.claim_shadow_growth_job_v1(date,uuid), public.finish_shadow_growth_job_v1(date,uuid,text) from public,anon,authenticated;
grant execute on function public.claim_shadow_growth_job_v1(date,uuid), public.finish_shadow_growth_job_v1(date,uuid,text) to service_role;
commit;
