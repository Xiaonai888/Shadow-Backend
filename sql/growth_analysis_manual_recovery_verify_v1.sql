SELECT p.oid IS NOT NULL AS rpc_exists, coalesce(p.prosecdef,false) AS security_definer,
coalesce(has_function_privilege('service_role',p.oid,'EXECUTE'),false) AS service_allowed,
coalesce(NOT has_function_privilege('anon',p.oid,'EXECUTE'),false) AS anon_blocked,
coalesce(NOT has_function_privilege('authenticated',p.oid,'EXECUTE'),false) AS authenticated_blocked
FROM (SELECT to_regprocedure('public.recover_shadow_growth_job_v1(date,uuid)') AS oid) e LEFT JOIN pg_proc p ON p.oid=e.oid;
SELECT run_day,status,recovery_attempted,started_at,finished_at FROM public.shadow_growth_job_checkpoint ORDER BY run_day DESC LIMIT 3;
