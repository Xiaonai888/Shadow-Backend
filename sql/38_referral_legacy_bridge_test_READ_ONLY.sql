-- Catalog readiness only. No financial mutation and no activation.
WITH expected(signature) AS (VALUES
 ('public.shadow_referral_credit_reader_wallet_bridge_v1(uuid,text,numeric)'),
 ('public.shadow_referral_credit_reward_wallet_bridge_v1(uuid,uuid,bigint,bigint)'),
 ('public.shadow_referral_prepare_author_earning_v1(public.author_earnings,boolean)')
), f AS (SELECT signature,to_regprocedure(signature) AS oid FROM expected),
 cols(rel,col,typ) AS (VALUES
 ('user_wallets','diamond_balance','numeric(20,6)'),('user_wallets','gem_balance','integer'),('user_wallets','voucher_balance','integer'),
 ('user_wallets','user_id','uuid'),('reader_reward_history','amount_gems','integer'),('reader_reward_history','amount_vouchers','integer'),
 ('author_earnings','unlock_transaction_id','uuid'),('episode_unlock_transactions','amount','integer'),('episode_unlock_transactions','id','uuid')
), checks AS (
 SELECT signature AS test,CASE WHEN oid IS NOT NULL AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT has_function_privilege('service_role',oid,'EXECUTE') THEN 'PASS' ELSE 'FAIL' END AS status FROM f
 UNION ALL SELECT 'SCHEMA '||rel||'.'||col,CASE WHEN EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=to_regclass('public.'||rel) AND a.attname=col AND a.attnum>0 AND NOT a.attisdropped AND format_type(a.atttypid,a.atttypmod)=typ) THEN 'PASS' ELSE 'FAIL' END FROM cols
 UNION ALL SELECT 'CREDIT RECEIPTS RLS',CASE WHEN EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('public.shadow_referral_legacy_credit_receipts_v1') AND relrowsecurity AND relforcerowsecurity) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'CREDIT RECEIPTS PRIVATE',CASE WHEN NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS r(role_name) CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) AS p(priv) WHERE has_table_privilege(role_name,'public.shadow_referral_legacy_credit_receipts_v1',priv)) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'REFERRAL DISABLED',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND NOT enabled) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'REWARDS DISABLED',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_reward_policy_v1 WHERE id=1 AND NOT enabled) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'MINIMUM WITHDRAWAL $10',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND min_withdrawal_usd=10) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'CANONICAL AUTHOR EARNING WRITER / REFUND / ORDER AGGREGATE','MANUAL_REQUIRED'
 UNION ALL SELECT 'PAID FUNDING / PROMOTION / QUALIFICATION VERIFICATION','MANUAL_REQUIRED'
 UNION ALL SELECT 'SHARED PAYMENT / AUTH / API / ACTUAL ATOMIC TRANSACTION TESTS','MANUAL_REQUIRED'
) SELECT test,status FROM checks ORDER BY test;
