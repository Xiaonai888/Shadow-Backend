-- Structural checks only. Does not release money, enable policy or execute credits.
WITH f AS (SELECT to_regprocedure('public.shadow_referral_release_telegram_verified_v1(uuid,uuid,text,text,text)') AS oid),
d AS (SELECT oid, CASE WHEN oid IS NOT NULL THEN pg_get_functiondef(oid) ELSE '' END AS definition FROM f),
checks AS (
 SELECT 'ABA_PAYMENT_LINK_RPC' AS test, CASE WHEN oid IS NOT NULL AND position('aba_payment_link' in definition)>0 AND position('REFERRAL_TELEGRAM_RECEIPT_MISMATCH' in definition)>0 THEN 'PASS' ELSE 'FAIL' END AS status FROM d
 UNION ALL SELECT 'SERVICE_ROLE_ONLY',CASE WHEN oid IS NOT NULL AND has_function_privilege('service_role',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') THEN 'PASS' ELSE 'FAIL' END FROM d
 UNION ALL SELECT 'LEGACY_TELEGRAM_RPC',CASE WHEN to_regprocedure('public.release_payment_from_telegram(uuid,uuid,text,text,text)') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'BINANCE_WRAPPER',CASE WHEN to_regprocedure('public.shadow_referral_auto_credit_binance_v1(integer)') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'RECEIPT_COLUMNS',CASE WHEN (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='telegram_payments' AND column_name IN ('id','trx_id','amount_usd','currency','status','match_status','matched_payment_id','matched_user_id'))=8 THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'POLICY_DISABLED',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND enabled=false) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'TRACKING_DORMANT',CASE WHEN EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.user_wallets'::regclass AND tgname='trg_shadow_referral_paid_funding_debit_v1' AND tgenabled='D') THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'AUTHENTIC_RECEIPT / UNIQUE ORDER / LIVE CREDIT / REFUND','MANUAL_REQUIRED'
) SELECT test,status FROM checks ORDER BY test;
