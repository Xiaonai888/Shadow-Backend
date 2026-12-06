WITH f AS (SELECT to_regprocedure('public.shadow_referral_owner_qr_decision_v1(uuid,uuid,text,text,boolean)') a,to_regprocedure('public.shadow_referral_owner_qr_inspect_v1(uuid)') b,to_regprocedure('public.shadow_referral_owner_reject_pending_v1(uuid,uuid,uuid,text)') c),checks AS (
 SELECT 'OWNER_QR_DECISION_RPC' test,a IS NOT NULL ok FROM f UNION ALL
 SELECT 'OWNER_QR_INSPECT_RPC',b IS NOT NULL FROM f UNION ALL
 SELECT 'OWNER_PENDING_REJECT_RPC',c IS NOT NULL FROM f UNION ALL
 SELECT 'OWNER_RPC_SECURITY',coalesce((SELECT count(*)=3 AND bool_and(prosecdef AND has_function_privilege('service_role',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE')) FROM pg_proc WHERE oid IN (a,b,c)),false) FROM f UNION ALL
 SELECT 'QR_DECISION_CONSTRAINT',EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('public.shadow_referral_qr_review_v1') AND conname='shadow_referral_qr_review_decision_v1' AND convalidated) UNION ALL
 SELECT 'QR_OPEN_INDEX',to_regclass('public.shadow_referral_qr_review_open_v1') IS NOT NULL UNION ALL
 SELECT 'QR_RLS',coalesce((SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=to_regclass('public.shadow_referral_qr_review_v1')),false) UNION ALL
 SELECT 'POLICY_DISABLED',coalesce((SELECT NOT enabled FROM public.shadow_referral_policy_v1 WHERE id=1),false)
 ) SELECT test,CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END status FROM checks
 UNION ALL SELECT 'OWNER_PIN / BANK_APP_ACCOUNT_CHECK / APPROVAL_REPLAY','MANUAL_REQUIRED'
 UNION ALL SELECT 'PENDING_REJECT_ROLLBACK / CONCURRENT_CANCEL','MANUAL_REQUIRED'
 UNION ALL SELECT 'INDEPENDENT_BANK_SETTLEMENT / CROSS_PROGRAM_CLAIM','MANUAL_REQUIRED' ORDER BY test;
