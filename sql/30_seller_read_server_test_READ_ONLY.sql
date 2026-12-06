-- Metadata checks only. No live account, policy change, or payment data mutation.
WITH f AS (SELECT to_regprocedure('public.shadow_seller_read_server_v1(text,uuid,integer)') oid), checks AS (
 SELECT 'read RPC exists, stable, security definer, fixed search path' test,coalesce((SELECT p.prosecdef AND p.provolatile='s' AND p.proconfig @> ARRAY['search_path=pg_catalog'] FROM pg_proc p JOIN f ON p.oid=f.oid),false) ok
 UNION ALL SELECT 'service role execute only',coalesce((SELECT has_function_privilege('service_role',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') FROM f),false)
 UNION ALL SELECT 'no PUBLIC execute',coalesce((SELECT NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') FROM pg_proc p JOIN f ON p.oid=f.oid),false)
 UNION ALL SELECT 'internal finance overview still private',coalesce(NOT has_function_privilege('service_role',to_regprocedure('public.shadow_seller_finance_overview_v1(uuid)'),'EXECUTE'),false)
 UNION ALL SELECT 'internal finance history still private',coalesce(NOT has_function_privilege('service_role',to_regprocedure('public.shadow_seller_finance_history_v1(uuid,integer)'),'EXECUTE'),false)
 UNION ALL SELECT 'seller policy remains disabled',EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled)
 UNION ALL SELECT 'canonical user active column exists',EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.users') AND attname='is_active' AND atttypid='boolean'::regtype AND attnum>0 AND NOT attisdropped)
) SELECT test,CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END result FROM checks ORDER BY test;
