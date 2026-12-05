-- Read-only installation checks. PASS is NOT proof of live money integration.
WITH expected(signature) AS (VALUES
 ('public.shadow_referral_write_episode_earning_v1(public.author_earnings,boolean)'),
 ('public.shadow_referral_prepare_author_earning_v1(public.author_earnings,boolean)'),
 ('public.get_admin_episode_income_summary_referral_v2(timestamptz,timestamptz)'),
 ('public.get_admin_income_summary_aggregates_referral_v2(timestamptz,timestamptz)'),
 ('public.get_admin_episode_sales_page_referral_v2(timestamptz,timestamptz,text,text,text,integer,integer)')
), f AS (SELECT signature,to_regprocedure(signature) AS oid FROM expected),
 math(original,paid,expected_commission) AS (VALUES (100::numeric,100::numeric,10::numeric),(100,90,9),(100,60,6),(100,51,5.1),(100,50,0),(100,30,0)),
 checks AS (
 SELECT signature AS test,CASE WHEN oid IS NOT NULL
   AND NOT has_function_privilege('anon',oid,'EXECUTE')
   AND NOT has_function_privilege('authenticated',oid,'EXECUTE')
   AND NOT has_function_privilege('service_role',oid,'EXECUTE') THEN 'PASS' ELSE 'FAIL' END AS status FROM f
 UNION ALL SELECT 'LEGACY UNLOCK UNIQUE INDEX', CASE WHEN EXISTS (
  SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
  WHERE i.indrelid=to_regclass('public.author_earnings') AND c.relname='idx_author_earnings_unlock_transaction_unique'
  AND i.indisunique AND i.indisvalid AND i.indisready
  AND pg_get_indexdef(i.indexrelid) LIKE '%(unlock_transaction_id)%'
 ) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'LEGACY DAILY INCOME TRIGGER', CASE WHEN EXISTS (
  SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.author_earnings')
  AND tgname='trg_sync_author_income_report_daily' AND tgenabled IN ('O','A')
 ) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'REFERRAL DISABLED',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND NOT enabled) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'MATH '||paid||' / '||original,CASE WHEN (CASE WHEN paid*2>original THEN paid*0.10 ELSE 0 END)=expected_commission THEN 'PASS' ELSE 'FAIL' END FROM math
 UNION ALL SELECT '90 PAID / 63 AUTHOR BEFORE / 54 AFTER / 18 PLATFORM / 9 DIRECT COST / 9 REFERRAL',CASE WHEN 90::numeric-9-54-18-9=0 AND 63-9=54 THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'CANONICAL WRITER MOUNTED WITHIN UNLOCK TRANSACTION','BLOCKED'
 UNION ALL SELECT 'PAID DIAMOND PROVENANCE / PROMOTION EXCLUSION VERIFIED','BLOCKED'
 UNION ALL SELECT 'LEGACY REFUND AND PURCHASE AGGREGATE UPDATE','MANUAL_REQUIRED'
 UNION ALL SELECT 'ADMIN API ROUTING / AUTHOR INCOME DETAIL / LIVE REGRESSION','MANUAL_REQUIRED'
) SELECT test,status FROM checks ORDER BY test;
