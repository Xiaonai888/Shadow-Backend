begin;
-- Only expired operational rows; preserve all running claims for investigation.
create or replace function public.cleanup_shadow_growth_storage_v1()
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare d date := (now() at time zone 'Asia/Phnom_Penh')::date; a integer; j integer;
begin
 if not pg_try_advisory_xact_lock(728341,22) then
 return jsonb_build_object('status','busy','day',d,'ai_deleted',0,'jobs_deleted',0); end if;
 delete from public.shadow_growth_ai_reports where target_day in (
 select target_day from public.shadow_growth_ai_reports where target_day < d-7 and status in ('completed','failed') and finished_at < now()-interval '7 days' order by target_day limit 100 for update skip locked);
 get diagnostics a = row_count;
 delete from public.shadow_growth_job_checkpoint where run_day in (
 select run_day from public.shadow_growth_job_checkpoint where run_day < d-90 and status in ('observed','partial','failed') and finished_at < now()-interval '90 days' order by run_day limit 100 for update skip locked);
 get diagnostics j = row_count;
 return jsonb_build_object('status','completed','day',d,'ai_deleted',a,'jobs_deleted',j);
end; $$;
revoke all on function public.cleanup_shadow_growth_storage_v1() from public,anon,authenticated;
grant execute on function public.cleanup_shadow_growth_storage_v1() to service_role;
commit;
