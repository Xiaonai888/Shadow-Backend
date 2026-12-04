-- Run after 02 and 03. Read-only; no real accounts or financial data touched.
WITH expected(table_name) AS (VALUES
 ('shadow_referral_policy_v1'),('shadow_referral_codes_v1'),('shadow_referral_links_v1')
), relations AS (
 SELECT e.table_name,c.oid,c.relrowsecurity,c.relforcerowsecurity
 FROM expected e LEFT JOIN pg_catalog.pg_class c ON c.relname=e.table_name AND c.relnamespace=to_regnamespace('public') AND c.relkind='r'
), checks AS (
 SELECT 'table_exists: '||table_name AS test, oid IS NOT NULL AS passed FROM relations
 UNION ALL SELECT 'RLS forced: '||table_name, COALESCE(relrowsecurity AND relforcerowsecurity,false) FROM relations
 UNION ALL SELECT 'no direct anon/authenticated access: '||table_name,
   COALESCE(NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AND NOT has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),false) FROM relations
 UNION ALL SELECT 'service role read-only: '||table_name,
   COALESCE(has_table_privilege('service_role',oid,'SELECT') AND NOT has_table_privilege('service_role',oid,'INSERT,UPDATE,DELETE,TRUNCATE'),false) FROM relations
 UNION ALL SELECT 'one binding per reader', EXISTS (
   SELECT 1 FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_attribute a ON a.attrelid=c.conrelid
   WHERE c.conrelid=to_regclass('public.shadow_referral_links_v1') AND c.contype='p' AND a.attname='reader_id' AND c.conkey=ARRAY[a.attnum])
 UNION ALL SELECT 'self referral blocked', EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid=to_regclass('public.shadow_referral_links_v1') AND conname='shadow_referral_not_self_v1' AND convalidated)
 UNION ALL SELECT 'one-year constraint', EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid=to_regclass('public.shadow_referral_links_v1') AND conname='shadow_referral_one_year_v1' AND convalidated)
 UNION ALL SELECT 'referral page index', to_regclass('public.shadow_referral_links_referrer_page_v1') IS NOT NULL
 UNION ALL SELECT 'expiry index', to_regclass('public.shadow_referral_links_referrer_expiry_v1') IS NOT NULL
 UNION ALL SELECT 'policy disabled and values correct', EXISTS (
  SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND NOT enabled AND commission_bps=1000 AND excluded_price_ratio_bps=5000 AND commission_years=1 AND min_withdrawal_usd=10.00 AND page_size=10)
)
SELECT test, CASE WHEN passed THEN 'PASS' ELSE 'FAIL' END AS status FROM checks ORDER BY test;
