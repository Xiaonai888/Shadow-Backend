-- Metadata/permission checks, no production catalog changes.
WITH f AS (SELECT to_regprocedure('public.shadow_seller_catalog_server_v1(text,uuid,uuid,jsonb)') oid), deps(sig) AS (VALUES
 ('public.shadow_seller_require_enabled_v1()'),('public.shadow_seller_lock_owned_store_v1(uuid,uuid)'),('public.shadow_seller_create_store_v1(uuid,text,text,text,text)'),('public.shadow_seller_update_store_v1(uuid,uuid,text,text,text)'),('public.shadow_seller_save_category_v1(uuid,uuid,uuid,text,integer)'),('public.shadow_seller_remove_category_v1(uuid,uuid,uuid)'),('public.shadow_seller_remove_book_v1(uuid,uuid,uuid)')),
 checks AS (
 SELECT 'catalog RPC exists, volatile, fixed search path' test,coalesce((SELECT p.prosecdef AND p.provolatile='v' AND p.proconfig @> ARRAY['search_path=pg_catalog'] FROM pg_proc p JOIN f ON p.oid=f.oid),false) ok
 UNION ALL SELECT 'service role execute only',coalesce((SELECT has_function_privilege('service_role',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') FROM f),false)
 UNION ALL SELECT 'no PUBLIC execute',coalesce((SELECT NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') FROM pg_proc p JOIN f ON p.oid=f.oid),false)
 UNION ALL SELECT 'private dependency: '||sig,coalesce((SELECT NOT p.prosecdef AND NOT has_function_privilege('service_role',p.oid,'EXECUTE') AND NOT has_function_privilege('anon',p.oid,'EXECUTE') AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') FROM pg_proc p WHERE p.oid=to_regprocedure(sig)),false) FROM deps
 UNION ALL SELECT 'previous read RPC exists',to_regprocedure('public.shadow_seller_read_server_v1(text,uuid,integer)') IS NOT NULL
 UNION ALL SELECT 'seller policy remains disabled',EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled)
 ) SELECT test,CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END result FROM checks ORDER BY test;
