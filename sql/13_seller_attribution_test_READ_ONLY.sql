-- Batch 03 / 13. Metadata-only test. Safe with missing prerequisites.
-- Never enables program, inserts fake users, or changes production records.
WITH expected(signature) AS (VALUES
 ('public.shadow_seller_require_enabled_v1()'),
 ('public.shadow_seller_lock_buyer_v1(uuid)'),
 ('public.shadow_seller_record_click_v1(uuid,uuid,uuid,text,boolean)'),
 ('public.shadow_seller_record_interest_v1(uuid,uuid,uuid,boolean)'),
 ('public.shadow_seller_activate_attribution_v1(uuid,uuid,uuid,boolean)'),
 ('public.shadow_seller_expire_attributions_v1(integer)')
), f AS (
 SELECT e.signature,p.oid,p.prosecdef,p.proconfig,p.proacl,p.proowner
 FROM expected e LEFT JOIN pg_catalog.pg_proc p ON p.oid=to_regprocedure(e.signature)
), expected_indexes(name) AS (VALUES
 ('shadow_seller_attribution_open_pair_v1'),('shadow_seller_attribution_new_once_v1'),('shadow_seller_attribution_reactivation_once_v1'),('shadow_seller_attribution_buyer_state_v1'),('shadow_seller_attribution_expiry_v1')
), checks AS (
 SELECT 'FUNCTION' AS category,signature AS item,CASE WHEN oid IS NULL THEN 'MISSING' ELSE 'PASS' END AS status FROM f
 UNION ALL SELECT 'INVOKER_SEARCH_PATH',signature,CASE WHEN oid IS NULL THEN 'MISSING' WHEN NOT prosecdef AND coalesce(proconfig @> ARRAY['search_path=pg_catalog'],false) THEN 'PASS' ELSE 'FAIL' END FROM f
 UNION ALL SELECT 'NO_API_EXECUTE',signature,CASE WHEN oid IS NULL THEN 'MISSING' WHEN NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('service_role',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') THEN 'PASS' ELSE 'FAIL' END FROM f
 UNION ALL SELECT 'INDEX',e.name,CASE WHEN i.indexrelid IS NULL THEN 'MISSING' WHEN i.indisvalid AND i.indisready AND i.indrelid=to_regclass('public.shadow_seller_attributions_v1') AND (e.name NOT IN ('shadow_seller_attribution_open_pair_v1','shadow_seller_attribution_new_once_v1','shadow_seller_attribution_reactivation_once_v1') OR (i.indisunique AND i.indpred IS NOT NULL)) THEN 'PASS' ELSE 'FAIL' END FROM expected_indexes e LEFT JOIN pg_index i ON i.indexrelid=to_regclass('public.'||e.name)
 UNION ALL SELECT 'TABLE_SECURITY','attributions_rls',CASE WHEN c.oid IS NULL THEN 'MISSING' WHEN c.relrowsecurity AND c.relforcerowsecurity AND NOT has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('service_role',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') THEN 'PASS' ELSE 'FAIL' END FROM (SELECT 1) x LEFT JOIN pg_class c ON c.oid=to_regclass('public.shadow_seller_attributions_v1')
 UNION ALL SELECT 'POLICY','seller_disabled',CASE WHEN to_regclass('public.shadow_seller_policy_v1') IS NULL THEN 'MISSING' WHEN cardinality(xpath('/table/row',query_to_xml('SELECT id FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled',false,false,'')))=1 THEN 'PASS' ELSE 'FAIL' END
)
SELECT category,item,status FROM checks
UNION ALL SELECT 'SUMMARY','batch_03_attribution_metadata_only',CASE WHEN bool_and(status='PASS') THEN 'PASS' ELSE 'FAIL' END FROM checks
ORDER BY category,item;
