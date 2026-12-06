WITH f AS (SELECT to_regprocedure('public.shadow_referral_qr_review_server_v1(text,uuid,uuid,text,text,text,integer,text,integer)') AS a,to_regprocedure('public.shadow_referral_admin_withdrawal_detail_server_v1(uuid)') AS b),
 checks AS (
 SELECT 'QR_REVIEW_TABLE' test,to_regclass('public.shadow_referral_qr_review_v1') IS NOT NULL ok UNION ALL
 SELECT 'QR_REVIEW_RLS',coalesce((SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=to_regclass('public.shadow_referral_qr_review_v1')),false) UNION ALL
 SELECT 'QR_REVIEW_SINGLE_OPEN',to_regclass('public.shadow_referral_qr_review_open_v1') IS NOT NULL UNION ALL
 SELECT 'QR_REVIEW_RPC',a IS NOT NULL FROM f UNION ALL
 SELECT 'ADMIN_DETAIL_RPC',b IS NOT NULL FROM f UNION ALL
 SELECT 'RPC_SECURITY_DEFINER',coalesce((SELECT bool_and(prosecdef) AND count(*)=2 FROM pg_proc WHERE oid IN (a,b)),false) FROM f UNION ALL
 SELECT 'RPC_SERVICE_ROLE_ONLY',coalesce(a IS NOT NULL AND b IS NOT NULL AND has_function_privilege('service_role',a,'EXECUTE') AND has_function_privilege('service_role',b,'EXECUTE') AND NOT has_function_privilege('anon',a,'EXECUTE') AND NOT has_function_privilege('authenticated',a,'EXECUTE') AND NOT has_function_privilege('anon',b,'EXECUTE') AND NOT has_function_privilege('authenticated',b,'EXECUTE'),false) FROM f UNION ALL
 SELECT 'QR_TABLE_NO_DIRECT_ACCESS',coalesce((SELECT bool_and(NOT has_table_privilege(role_name,to_regclass('public.shadow_referral_qr_review_v1'),privilege_name)) FROM unnest(ARRAY['anon','authenticated','service_role']) AS roles(role_name) CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) AS privileges(privilege_name)),false) UNION ALL
 SELECT 'POLICY_DISABLED',coalesce((SELECT NOT enabled FROM public.shadow_referral_policy_v1 WHERE id=1),false)
 ) SELECT test,CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END status FROM checks
 UNION ALL SELECT 'PRIVATE_R2_CORS / UPLOAD / FINALIZE / REPLAY / CLEANUP','MANUAL_REQUIRED'
 UNION ALL SELECT 'BANK_ACCOUNT_VERIFICATION / SHARED_PAYMENT_CLAIM / CONFIRM_PAYMENT','MANUAL_REQUIRED' ORDER BY test;
