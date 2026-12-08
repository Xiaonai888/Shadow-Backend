-- Read-only preflight: no queue claims, test payments, storage changes or secrets.
select c.relname as table_name,c.relrowsecurity as rls_enabled,
  has_table_privilege('anon',c.oid,'SELECT') as anon_select,
  has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_select,
  has_table_privilege('service_role',c.oid,'INSERT') as service_role_direct_insert
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname='admin_media_jobs_v1';

select p.proname,pg_get_function_identity_arguments(p.oid) as args,p.prosecdef as security_definer,
  has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
  has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
  has_function_privilege('service_role',p.oid,'EXECUTE') as service_role_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in ('enqueue_story_payout_media_v1','claim_admin_media_job_v1','get_admin_media_job_status_v1','finish_admin_media_job_v1','confirm_story_payout_r2_v2')
order by p.proname;

-- Obtain the live financial function definition for crash/retry safety review.
-- This returns SQL source, not payout records or credential values.
select p.proname,pg_get_function_identity_arguments(p.oid) as args,pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname='confirm_story_payout_r2_v2';
