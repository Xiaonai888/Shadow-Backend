-- Read-only verification; running rows are never automatically reclaimed.
select run_day,status,started_at,finished_at from public.shadow_growth_job_checkpoint order by run_day desc limit 30;
select relrowsecurity from pg_class where oid='public.shadow_growth_job_checkpoint'::regclass;
select has_function_privilege('anon','public.claim_shadow_growth_job_v1(date,uuid)','execute') as anon_claim,
 has_function_privilege('authenticated','public.finish_shadow_growth_job_v1(date,uuid,text)','execute') as authenticated_finish,
 has_function_privilege('service_role','public.claim_shadow_growth_job_v1(date,uuid)','execute') as service_claim;
