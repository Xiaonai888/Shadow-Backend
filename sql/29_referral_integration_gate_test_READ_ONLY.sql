-- Read-only preflight. PASS means catalog/object check only, NOT runtime approval.
-- BLOCKED for bridges is expected until the exact legacy wallet schema is audited.
WITH functions(signature,category) AS (VALUES
 ('public.shadow_referral_collect_recovery_v1(uuid)','INTERNAL'),
 ('public.shadow_referral_reverse_with_recovery_v1(text,text,numeric)','INTERNAL'),
 ('public.shadow_referral_recovery_summary_v1(uuid)','INTERNAL'),
 ('public.shadow_referral_transfer_atomic_v1(uuid,text,numeric)','INTERNAL'),
 ('public.shadow_referral_qualify_atomic_v1(uuid,timestamp with time zone,boolean)','INTERNAL'),
 ('public.shadow_referral_reward_refund_review_v1(uuid)','INTERNAL'),
 ('public.shadow_referral_credit_reader_wallet_bridge_v1(uuid,text,numeric)','LEGACY_BRIDGE'),
 ('public.shadow_referral_credit_reward_wallet_bridge_v1(uuid,uuid,bigint,bigint)','LEGACY_BRIDGE')
), f AS (SELECT *,to_regprocedure(signature) AS oid FROM functions), checks AS (
 SELECT 'FUNCTION '||signature AS test,
 CASE WHEN oid IS NULL THEN CASE WHEN category='LEGACY_BRIDGE' THEN 'BLOCKED' ELSE 'FAIL' END
 WHEN has_function_privilege('anon',oid,'EXECUTE') OR has_function_privilege('authenticated',oid,'EXECUTE') OR has_function_privilege('service_role',oid,'EXECUTE') THEN 'FAIL'
 WHEN category='LEGACY_BRIDGE' AND (SELECT prorettype FROM pg_proc WHERE pg_proc.oid=f.oid)<>'boolean'::regtype THEN 'FAIL'
 ELSE 'PASS' END AS status FROM f
 UNION ALL SELECT 'RECOVERY TABLE RLS',CASE WHEN EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('public.shadow_referral_recovery_v1') AND relrowsecurity AND relforcerowsecurity) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'RECOVERY TABLE CLIENT WRITE REVOKED',CASE WHEN NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS x(role_name) CROSS JOIN unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) AS y(priv) WHERE coalesce(has_table_privilege(role_name,to_regclass('public.shadow_referral_recovery_v1'),priv),false)) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'RECOVERY TRIGGER '||t.name,CASE WHEN EXISTS(SELECT 1 FROM pg_trigger WHERE tgname=t.name AND tgrelid=to_regclass(t.table_name) AND tgenabled IN ('O','A') AND NOT tgisinternal) THEN 'PASS' ELSE 'FAIL' END
 FROM (VALUES ('shadow_referral_recovery_ledger_guard_v1','public.shadow_referral_ledger_v1'),('shadow_referral_recovery_credit_v1','public.shadow_referral_wallets_v1'),('shadow_referral_recovery_payment_guard_v1','public.shadow_referral_withdrawal_requests_v1')) AS t(name,table_name)
 UNION ALL SELECT 'REFERRAL DISABLED',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND NOT enabled) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'REWARDS DISABLED',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_reward_policy_v1 WHERE id=1 AND NOT enabled) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'MINIMUM WITHDRAWAL 10 USD',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND min_withdrawal_usd=10) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'CANONICAL UNLOCK / AUTHOR DEDUCTION / REFUND INTEGRATION','MANUAL_REQUIRED'
 UNION ALL SELECT 'REWARD REFUND REVIEW / PROVENANCE / LIVE TRANSACTION TEST','MANUAL_REQUIRED'
 UNION ALL SELECT 'SHARED BANK QR / ADMIN PAYMENT / AUTHENTICATION / API MOUNT','MANUAL_REQUIRED'
) SELECT test,status FROM checks ORDER BY test;
