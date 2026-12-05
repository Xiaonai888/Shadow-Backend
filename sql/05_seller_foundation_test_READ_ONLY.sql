-- Read-only batch 01 catalog verification. PASS does NOT mean live feature is ready.
WITH expected_tables(name) AS (VALUES
 ('shadow_seller_policy_v1'),('shadow_seller_stores_v1'),('shadow_seller_books_v1'),
 ('shadow_seller_categories_v1'),('shadow_seller_category_books_v1'),('shadow_seller_attributions_v1')
), tables AS (
 SELECT name,to_regclass('public.'||name) AS oid FROM expected_tables
), table_checks AS (
 SELECT 'TABLE' AS category,name AS item,CASE WHEN oid IS NULL THEN 'MISSING' ELSE 'PASS' END AS status FROM tables
 UNION ALL SELECT 'RLS_FORCE',t.name,CASE WHEN t.oid IS NULL THEN 'MISSING' WHEN c.relrowsecurity AND c.relforcerowsecurity THEN 'PASS' ELSE 'FAIL' END FROM tables t LEFT JOIN pg_class c ON c.oid=t.oid
 UNION ALL SELECT 'CLIENT_DENIED',name,CASE WHEN oid IS NULL THEN 'MISSING' WHEN NOT (has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) THEN 'PASS' ELSE 'FAIL' END FROM tables
 UNION ALL SELECT 'SERVICE_READ_ONLY',name,CASE WHEN oid IS NULL THEN 'MISSING' WHEN has_table_privilege('service_role',oid,'SELECT') AND NOT has_table_privilege('service_role',oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN 'PASS' ELSE 'FAIL' END FROM tables
), expected_indexes(name,is_unique) AS (VALUES
 ('shadow_seller_stores_v1_owner_user_id_key',true),('shadow_seller_stores_v1_id_owner_user_id_key',true),('shadow_seller_stores_v1_slug_key',true),
 ('shadow_seller_books_v1_pkey',true),('shadow_seller_books_v1_store_id_slot_no_key',true),
 ('shadow_seller_categories_v1_store_id_slot_no_key',true),('shadow_seller_categories_name_v1',true),
 ('shadow_seller_attribution_open_pair_v1',true),('shadow_seller_attribution_new_once_v1',true),('shadow_seller_attribution_reactivation_once_v1',true),
 ('shadow_seller_attribution_expiry_v1',false),('shadow_seller_books_page_v1',false)
), index_checks AS (
 SELECT 'INDEX' AS category,e.name AS item,CASE WHEN i.indexrelid IS NULL THEN 'MISSING' WHEN i.indisvalid AND i.indisready AND (NOT e.is_unique OR i.indisunique) THEN 'PASS' ELSE 'FAIL' END AS status
 FROM expected_indexes e LEFT JOIN pg_index i ON i.indexrelid=to_regclass('public.'||e.name)
), policy_checks AS (
 SELECT 'POLICY' AS category,'disabled_10pct_cap100' AS item,CASE WHEN count(*)=1 AND coalesce(bool_and(NOT enabled AND episode_commission_bps=1000 AND pdf_commission_bps=1000 AND combined_commission_cap_bps=1000 AND referral_priority AND book_limit=100),false) THEN 'PASS' ELSE 'FAIL' END AS status FROM public.shadow_seller_policy_v1 WHERE id=1
), constraints AS (
 SELECT 'CONSTRAINT' AS category,t.name||':'||c.conname AS item,CASE WHEN c.convalidated THEN 'PASS' ELSE 'FAIL' END AS status
 FROM tables t JOIN pg_constraint c ON c.conrelid=t.oid
), no_triggers AS (
 SELECT 'NO_BUSINESS_TRIGGERS' AS category,t.name AS item,CASE WHEN t.oid IS NULL THEN 'MISSING' WHEN EXISTS(SELECT 1 FROM pg_trigger g WHERE g.tgrelid=t.oid AND NOT g.tgisinternal) THEN 'FAIL' ELSE 'PASS' END AS status FROM tables t
), results AS (
 SELECT * FROM table_checks UNION ALL SELECT * FROM index_checks UNION ALL SELECT * FROM policy_checks UNION ALL SELECT * FROM constraints UNION ALL SELECT * FROM no_triggers
)
SELECT category,item,status FROM results
UNION ALL SELECT 'SUMMARY','batch_01_foundation_only',CASE WHEN count(*)>0 AND bool_and(status='PASS') THEN 'PASS' ELSE 'FAIL' END FROM results
ORDER BY category,item;
