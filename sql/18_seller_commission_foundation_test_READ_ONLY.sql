-- Batch 04 / 18. Metadata and pure-calculation tests; no production data writes.
-- Shared wallet compatibility is a prerequisite, NOT evidence of live integration.
WITH expected_tables(name) AS (VALUES
 ('shadow_seller_commissions_v1'),('shadow_seller_commission_reversals_v1')
), expected_functions(signature) AS (VALUES
 ('public.shadow_seller_commission_amount_v1(text,text,numeric,numeric,numeric)'),
 ('public.shadow_seller_resolve_commission_v1(text,text,uuid,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean,boolean)')
), f AS (
 SELECT e.signature,p.oid,p.prosecdef,p.proconfig,p.proacl,p.proowner FROM expected_functions e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
), t AS (
 SELECT e.name,c.oid,c.relrowsecurity,c.relforcerowsecurity,c.relacl,c.relowner FROM expected_tables e LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||e.name)
), required_tables(name) AS (VALUES
 ('shadow_referral_policy_v1'),('shadow_referral_codes_v1'),('shadow_referral_links_v1'),('shadow_referral_commissions_v1'),('shadow_referral_wallets_v1'),('shadow_referral_ledger_v1'),('shadow_seller_policy_v1'),('shadow_seller_attributions_v1')
), required_functions(signature) AS (VALUES
 ('public.shadow_referral_active_referrer_v1(uuid,timestamptz)'),('public.shadow_referral_apply_ledger_v1(uuid,text,text,numeric,numeric)'),('public.shadow_seller_lock_buyer_v1(uuid)'),('public.shadow_seller_activate_attribution_v1(uuid,uuid,uuid,boolean)')
), expected_constraints(table_name,name) AS (VALUES
 ('shadow_seller_commissions_v1','shadow_seller_commission_source_once_v1'),('shadow_seller_commission_reversals_v1','shadow_seller_refund_source_once_v1')
), quote_tests(name,kind,mode,original,paid,author_amount,wanted) AS (VALUES
 ('episode_10_percent','episode','all_positive_paid',10::numeric,10::numeric,9::numeric,1::numeric),
 ('discount_after_price','episode','all_positive_paid',10,8,7,0.8),
 ('same_referral_50_percent_excluded','episode','same_as_referral',10,5,4,0),
 ('same_referral_below_50_percent_discount','episode','same_as_referral',10,5.0001,4,0.50001),
 ('positive_paid_mode_50_percent','episode','all_positive_paid',10,5,4,0.5),
 ('pdf_native_usd','pdf','all_positive_paid',5,3.99,3,0.399),
 ('unconfirmed_mode','episode','unconfirmed',10,8,7,0),
 ('free_unlock','episode','all_positive_paid',10,0,0,0),
 ('insufficient_author_allocation','episode','all_positive_paid',10,10,0.9,0)
), checks AS (
 SELECT 'TABLE'::text AS category,name AS item,CASE WHEN oid IS NULL THEN 'MISSING' ELSE 'PASS' END AS status FROM t
 UNION ALL SELECT 'TABLE_SECURITY',name,CASE WHEN oid IS NULL THEN 'MISSING' WHEN relrowsecurity AND relforcerowsecurity AND NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AND NOT has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AND has_table_privilege('service_role',oid,'SELECT') AND NOT has_table_privilege('service_role',oid,'INSERT,UPDATE,DELETE,TRUNCATE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee=0) THEN 'PASS' ELSE 'FAIL' END FROM t
 UNION ALL SELECT 'FUNCTION',signature,CASE WHEN oid IS NULL THEN 'MISSING' ELSE 'PASS' END FROM f
 UNION ALL SELECT 'INVOKER_SEARCH_PATH',signature,CASE WHEN oid IS NULL THEN 'MISSING' WHEN NOT prosecdef AND coalesce(proconfig @> ARRAY['search_path=pg_catalog'],false) THEN 'PASS' ELSE 'FAIL' END FROM f
 UNION ALL SELECT 'NO_API_EXECUTE',signature,CASE WHEN oid IS NULL THEN 'MISSING' WHEN NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('service_role',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') THEN 'PASS' ELSE 'FAIL' END FROM f
 UNION ALL SELECT 'DEPENDENCY_TABLE',name,CASE WHEN to_regclass('public.'||name) IS NULL THEN 'MISSING' ELSE 'PASS' END FROM required_tables
 UNION ALL SELECT 'DEPENDENCY_FUNCTION',signature,CASE WHEN to_regprocedure(signature) IS NULL THEN 'MISSING' ELSE 'PASS' END FROM required_functions
 UNION ALL SELECT 'UNIQUE_SOURCE',e.name,CASE WHEN c.oid IS NULL THEN 'MISSING' WHEN c.contype='u' AND c.convalidated THEN 'PASS' ELSE 'FAIL' END FROM expected_constraints e LEFT JOIN pg_constraint c ON c.conrelid=to_regclass('public.'||e.table_name) AND c.conname=e.name
 UNION ALL SELECT 'POLICY','seller_disabled',CASE WHEN to_regclass('public.shadow_seller_policy_v1') IS NULL THEN 'MISSING' WHEN cardinality(xpath('/table/row',query_to_xml('SELECT id FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled AND episode_commission_bps=1000 AND pdf_commission_bps=1000 AND combined_commission_cap_bps=1000 AND referral_priority',false,false,'')))=1 THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'QUOTE',name,CASE WHEN to_regprocedure('public.shadow_seller_commission_amount_v1(text,text,numeric,numeric,numeric)') IS NULL THEN 'MISSING' WHEN cardinality(xpath('/table/row',query_to_xml(format('SELECT 1 AS ok WHERE public.shadow_seller_commission_amount_v1(%L,%L,%L::numeric,%L::numeric,%L::numeric)=%L::numeric',kind,mode,original,paid,author_amount,wanted),false,false,'')))=1 THEN 'PASS' ELSE 'FAIL' END FROM quote_tests
)
SELECT category,item,status FROM checks
UNION ALL SELECT 'SUMMARY','batch_04_foundation_only',CASE WHEN bool_and(status='PASS') THEN 'PASS' ELSE 'FAIL' END FROM checks
ORDER BY category,item;
