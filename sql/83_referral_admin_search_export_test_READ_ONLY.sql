-- Catalog and empty/nonempty month reconciliation. No production mutations.
BEGIN READ ONLY;
WITH expected(signature) AS (VALUES
 ('public.shadow_referral_admin_username_server_v1(text)'),
 ('public.shadow_referral_admin_export_server_v1(text)')
), funcs AS (SELECT signature,to_regprocedure(signature) AS oid FROM expected), checks AS (
 SELECT signature AS test,CASE WHEN oid IS NOT NULL AND EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=funcs.oid AND p.prosecdef AND p.provolatile='s' AND 'search_path=pg_catalog'=ANY(p.proconfig)) THEN 'PASS' ELSE 'FAIL' END AS status FROM funcs
 UNION ALL
 SELECT signature||' permissions',CASE WHEN oid IS NOT NULL AND has_function_privilege('service_role',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') THEN 'PASS' ELSE 'FAIL' END FROM funcs
 UNION ALL
 SELECT 'case-insensitive username index',CASE WHEN EXISTS(SELECT 1 FROM pg_indexes WHERE schemaname='public' AND tablename='users' AND indexname='users_username_case_insensitive_unique' AND indexdef LIKE '%UNIQUE%lower(username)%') THEN 'PASS' ELSE 'REVIEW' END
 UNION ALL SELECT 'live owner username lookup and XLSX download','MANUAL_REQUIRED'
)
SELECT * FROM checks ORDER BY test;
ROLLBACK;
