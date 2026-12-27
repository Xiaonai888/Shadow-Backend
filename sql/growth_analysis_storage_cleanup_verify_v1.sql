-- Read-only verification; does not invoke cleanup.
select p.oid::regprocedure as function_name,p.prosecdef as security_definer,
 has_function_privilege('service_role',p.oid,'EXECUTE') as service_allowed,
 has_function_privilege('anon',p.oid,'EXECUTE') as anon_allowed,
 has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_allowed
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname='cleanup_shadow_growth_storage_v1' and p.pronargs=0;
