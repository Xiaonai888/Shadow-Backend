-- Read-only installation audit. No dummy requests or real bank transfers.
WITH tables(name) AS (VALUES ('shadow_referral_reader_payment_profiles_v1'),('shadow_referral_withdrawal_payment_evidence_v1')),
functions(signature) AS (VALUES
 ('public.shadow_referral_save_verified_reader_profile_v1(uuid,text,text,text,uuid)'),
 ('public.shadow_referral_reader_payment_profile_v1(uuid)'),
 ('public.shadow_referral_request_verified_withdrawal_v1(uuid,text,numeric,numeric)'),
 ('public.shadow_referral_confirm_verified_payment_v1(uuid,uuid,uuid,uuid,text,numeric,text)')),
checks AS (
 SELECT 'TABLE '||name AS test,CASE WHEN to_regclass('public.'||name) IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS status FROM tables
 UNION ALL SELECT 'RLS '||t.name,CASE WHEN c.relrowsecurity AND c.relforcerowsecurity THEN 'PASS' ELSE 'FAIL' END FROM tables t LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||t.name)
 UNION ALL SELECT 'PRIVATE TABLE '||t.name,CASE WHEN c.oid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM (VALUES ('anon'),('authenticated'),('service_role')) AS roles(role_name) CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE')) AS privileges(privilege_name) WHERE has_table_privilege(roles.role_name,c.oid,privileges.privilege_name)) THEN 'PASS' ELSE 'FAIL' END FROM tables t LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||t.name)
 UNION ALL SELECT 'FUNCTION '||signature,CASE WHEN to_regprocedure(signature) IS NOT NULL THEN 'PASS' ELSE 'FAIL' END FROM functions
 UNION ALL SELECT 'PRIVATE FUNCTION '||f.signature,CASE WHEN p.oid IS NOT NULL AND NOT p.prosecdef AND NOT EXISTS(SELECT 1 FROM (VALUES ('anon'),('authenticated'),('service_role')) AS roles(role_name) WHERE has_function_privilege(roles.role_name,p.oid,'EXECUTE')) THEN 'PASS' ELSE 'FAIL' END FROM functions f LEFT JOIN pg_proc p ON p.oid=to_regprocedure(f.signature)
 UNION ALL SELECT 'ONE ACTIVE READER PROFILE',CASE WHEN EXISTS(SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('public.shadow_referral_reader_profile_active_v1') AND indisunique AND indisvalid) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'UNIQUE PAYMENT REFERENCE',CASE WHEN EXISTS(SELECT 1 FROM pg_index WHERE indexrelid=to_regclass('public.shadow_referral_payment_evidence_reference_v1') AND indisunique AND indisvalid) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'REFERRAL DISABLED / MINIMUM $10',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND NOT enabled AND min_withdrawal_usd=10) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'SHARED PRIVATE QR UPLOAD / OWNERSHIP VERIFICATION','MANUAL_REQUIRED'
 UNION ALL SELECT 'SHARED BANK PROOF / OWNER PIN / CROSS-PROGRAM DEDUP','MANUAL_REQUIRED'
 UNION ALL SELECT 'TRUSTED DB EXECUTOR / CANONICAL RATE / REQUEST AND PAYMENT ADAPTER','MANUAL_REQUIRED'
 UNION ALL SELECT 'END-TO-END REQUEST / RESERVE / PAY / REJECT / RETRY','MANUAL_REQUIRED'
) SELECT test,status FROM checks ORDER BY test;
