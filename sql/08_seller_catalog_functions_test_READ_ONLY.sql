-- Batch 02 / 08. Read-only metadata gate, safe even when routines are missing.
-- Does not enable policy or create users, stores, purchases or ledger rows.
WITH expected(signature) AS (VALUES
 ('public.shadow_seller_require_enabled_v1()'),
 ('public.shadow_seller_lock_owned_store_v1(uuid,uuid)'),
 ('public.shadow_seller_create_store_v1(uuid,text,text,text,text)'),
 ('public.shadow_seller_update_store_v1(uuid,uuid,text,text,text)'),
 ('public.shadow_seller_save_book_v1(uuid,uuid,uuid,text,text,integer,uuid[],boolean)'),
 ('public.shadow_seller_remove_book_v1(uuid,uuid,uuid)'),
 ('public.shadow_seller_save_category_v1(uuid,uuid,uuid,text,integer)'),
 ('public.shadow_seller_remove_category_v1(uuid,uuid,uuid)')
), f AS (
 SELECT e.signature,p.oid,p.prosecdef,p.proconfig,p.proacl,p.proowner
 FROM expected e LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(e.signature)
), checks AS (
 SELECT 'FUNCTION' AS category,signature AS item,CASE WHEN oid IS NULL THEN 'MISSING' ELSE 'PASS' END AS status FROM f
 UNION ALL SELECT 'INVOKER_SEARCH_PATH',signature,CASE WHEN oid IS NULL THEN 'MISSING' WHEN NOT prosecdef AND coalesce(proconfig @> ARRAY['search_path=pg_catalog'],false) THEN 'PASS' ELSE 'FAIL' END FROM f
 UNION ALL SELECT 'NO_API_EXECUTE',signature,CASE WHEN oid IS NULL THEN 'MISSING' WHEN NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('service_role',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') THEN 'PASS' ELSE 'FAIL' END FROM f
), policy_check AS (
 -- query_to_xml resolves SQL at execution time only when the table exists;
 -- avoids a parser failure if Batch 01 was not installed.
 SELECT 'POLICY' AS category,'seller_disabled' AS item,CASE WHEN to_regclass('public.shadow_seller_policy_v1') IS NULL THEN 'MISSING' WHEN cardinality(xpath('/table/row',query_to_xml('SELECT id FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled',false,false,'')))=1 THEN 'PASS' ELSE 'FAIL' END AS status
), results AS (SELECT * FROM checks UNION ALL SELECT * FROM policy_check)
SELECT category,item,status FROM results
UNION ALL SELECT 'SUMMARY','batch_02_catalog_metadata_only',CASE WHEN bool_and(status='PASS') THEN 'PASS' ELSE 'FAIL' END FROM results
ORDER BY category,item;
