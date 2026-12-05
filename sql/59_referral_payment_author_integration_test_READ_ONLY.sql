-- Read-only structural checks; no payment, wallet debit or commission executed.
WITH expected(signature) AS (VALUES
 ('public.shadow_referral_release_telegram_verified_v1(uuid,uuid,text,text,text)'),
 ('public.shadow_referral_auto_credit_binance_v1(integer)'),
 ('public.shadow_referral_insert_author_earnings_v1(jsonb)')
), funcs AS (SELECT signature,to_regprocedure(signature) oid FROM expected),
checks AS (
 SELECT signature AS test,CASE WHEN oid IS NOT NULL AND NOT has_function_privilege('anon',oid,'EXECUTE')
 AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND has_function_privilege('service_role',oid,'EXECUTE') THEN 'PASS' ELSE 'FAIL' END status FROM funcs
 UNION ALL SELECT 'BINANCE EVIDENCE PRIVATE RLS',CASE WHEN EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relname='shadow_referral_binance_credit_evidence_v1' AND c.relrowsecurity
 AND NOT has_table_privilege('anon',c.oid,'SELECT') AND NOT has_table_privilege('authenticated',c.oid,'SELECT') AND NOT has_table_privilege('service_role',c.oid,'SELECT')) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'LEGACY TELEGRAM RPC',CASE WHEN to_regprocedure('public.release_payment_from_telegram(uuid,uuid,text,text,text)') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'LEGACY BINANCE AUTO RPC',CASE WHEN to_regprocedure('public.auto_credit_binance_checkout_v1(integer)') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'INTERNAL VERIFIED WRITER',CASE WHEN to_regprocedure('public.shadow_referral_write_proven_earning_v1(public.author_earnings)') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'PUBLIC SCHEMA CREATE RESTRICTED',CASE WHEN NOT(has_schema_privilege('anon','public','CREATE') OR has_schema_privilege('authenticated','public','CREATE') OR has_schema_privilege('service_role','public','CREATE')) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'ABA LEGACY SEARCH PATH',CASE WHEN EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('public.shadow_referral_release_aba_verified_v1(text,text,jsonb)') AND array_to_string(p.proconfig,',') LIKE '%search_path=pg_catalog, public, pg_temp%') THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'POLICY DISABLED',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND NOT enabled) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'TRACKING TRIGGER DORMANT',CASE WHEN EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.user_wallets'::regclass AND tgname='trg_shadow_referral_paid_funding_debit_v1' AND tgenabled='D') THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'BINANCE NO BACKFILL',CASE WHEN NOT EXISTS(SELECT 1 FROM public.shadow_referral_binance_credit_evidence_v1) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'TELEGRAM/BINANCE LIVE VERIFICATION AND CONCURRENT CUTOVER','MANUAL_REQUIRED'
 UNION ALL SELECT 'AUTHOR EARNING / STORY INCOME / REFUND END-TO-END','MANUAL_REQUIRED'
 UNION ALL SELECT 'PREMIUM AND MANUAL CREDIT FUNDING POLICY','BLOCKED'
 UNION ALL SELECT 'PACKAGE FUNDING POLICY AND MULTI-EP ACCOUNTING','BLOCKED'
) SELECT test,status FROM checks ORDER BY test;
