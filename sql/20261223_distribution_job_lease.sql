begin;
create or replace function public.shadow_distribution_claim_job(p_day date,p_token uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 if p_token is null or p_day is distinct from (now() at time zone 'Asia/Phnom_Penh')::date-1 then return false; end if;
 insert into public.story_distribution_job_runs as j(event_date,lease_token,lease_until)
 values(p_day,p_token,now()+interval '30 minutes')
 on conflict(event_date) do update set lease_token=excluded.lease_token,lease_until=excluded.lease_until
 where j.completed_at is null and j.lease_until<now();
 get diagnostics n=row_count;
 return n=1;
end; $$;
create or replace function public.shadow_distribution_finish_job(p_day date,p_token uuid,p_result jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 if p_result is null or jsonb_typeof(p_result)<>'object' or p_result->>'ok' is distinct from 'true' then return false; end if;
 update public.story_distribution_job_runs set completed_at=now(),result=p_result
 where event_date=p_day and lease_token=p_token and completed_at is null and lease_until>now();
 get diagnostics n=row_count;
 return n=1;
end; $$;
revoke all on function public.shadow_distribution_claim_job(date,uuid),public.shadow_distribution_finish_job(date,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.shadow_distribution_claim_job(date,uuid),public.shadow_distribution_finish_job(date,uuid,jsonb) to service_role;
commit;
