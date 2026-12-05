-- Schema/permission checks only. No wallet mutations; no payment release.
WITH expected(signature,server_execute) AS (VALUES
 ('public.shadow_referral_paid_funding_debit_v1()',false),
 ('public.shadow_referral_require_funding_tracking_v1()',false),
 ('public.shadow_referral_release_aba_verified_v1(text,text,jsonb)',true),
 ('public.shadow_referral_commit_funded_unlock_v1(uuid,text,uuid,numeric,text,jsonb,jsonb)',true),
 ('public.shadow_referral_write_proven_earning_v1(public.author_earnings)',false)
), funcs AS (SELECT *,to_regprocedure(signature) oid FROM expected),
 tables(name) AS (VALUES ('shadow_referral_paid_funding_v1'),('shadow_referral_paid_credit_evidence_v1'),('shadow_referral_paid_unlock_evidence_v1')),
 checks AS (
 SELECT signature test,CASE WHEN oid IS NOT NULL AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND has_function_privilege('service_role',oid,'EXECUTE')=server_execute THEN 'PASS' ELSE 'FAIL' END status FROM funcs
 UNION ALL SELECT name||' PRIVATE RLS',CASE WHEN EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=name AND c.relrowsecurity AND NOT has_table_privilege('anon',c.oid,'SELECT') AND NOT has_table_privilege('authenticated',c.oid,'SELECT') AND NOT has_table_privilege('service_role',c.oid,'SELECT')) THEN 'PASS' ELSE 'FAIL' END FROM tables
 UNION ALL SELECT 'TRACKING TRIGGER DORMANT',CASE WHEN EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.user_wallets'::regclass AND tgname='trg_shadow_referral_paid_funding_debit_v1' AND tgenabled='D') THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'POLICY DISABLED',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND NOT enabled) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'NO BACKFILL',CASE WHEN NOT EXISTS(SELECT 1 FROM public.shadow_referral_paid_funding_v1) AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_paid_credit_evidence_v1) AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_paid_unlock_evidence_v1) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'LEGACY ABA RPC EXISTS',CASE WHEN to_regprocedure('public.release_aba_payment(text,text,jsonb)') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'LEGACY UNLOCK RPC EXISTS',CASE WHEN to_regprocedure('public.commit_diamond_episode_unlock_purchase(uuid,text,uuid,numeric,text,jsonb,jsonb)') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'BATCH 15 WRITER EXISTS',CASE WHEN to_regprocedure('public.shadow_referral_write_episode_earning_v1(public.author_earnings,boolean)') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'STAGING PAYMENT AND UNLOCK CONCURRENCY TEST','MANUAL_REQUIRED'
 UNION ALL SELECT 'TELEGRAM / BINANCE / MANUAL / PREMIUM FUNDING','BLOCKED'
 UNION ALL SELECT 'PACKAGE / REFUND / AUTHOR ACCOUNTING CUTOVER','BLOCKED'
) SELECT test,status FROM checks ORDER BY test;
