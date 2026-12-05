-- Structural checks only. Does not create a transfer or alter policy/balances.
WITH f AS (
 SELECT to_regprocedure('public.shadow_referral_transfer_server_v1(uuid,uuid,numeric)') AS id,
        to_regprocedure('public.shadow_referral_transfer_atomic_v1(uuid,text,numeric)') AS atomic_id,
        to_regprocedure('public.shadow_referral_transfer_debit_v1(uuid,text,numeric)') AS debit_id,
        to_regprocedure('public.shadow_referral_credit_reader_wallet_bridge_v1(uuid,text,numeric)') AS bridge_id
), checks AS (
 SELECT 'SERVER RPC EXISTS' AS test, id IS NOT NULL AS ok FROM f
 UNION ALL SELECT 'SERVER RPC SECURITY DEFINER',coalesce((SELECT prosecdef FROM pg_proc WHERE oid=f.id),false) FROM f
 UNION ALL SELECT 'SERVER RPC FIXED SEARCH PATH',coalesce((SELECT 'search_path=pg_catalog'=ANY(proconfig) FROM pg_proc WHERE oid=f.id),false) FROM f
 UNION ALL SELECT 'SERVICE ROLE EXECUTE',coalesce(has_function_privilege('service_role',id,'EXECUTE'),false) FROM f
 UNION ALL SELECT 'ANON BLOCKED',id IS NOT NULL AND NOT coalesce(has_function_privilege('anon',id,'EXECUTE'),true) FROM f
 UNION ALL SELECT 'AUTHENTICATED BLOCKED',id IS NOT NULL AND NOT coalesce(has_function_privilege('authenticated',id,'EXECUTE'),true) FROM f
 UNION ALL SELECT 'PUBLIC EXECUTE BLOCKED',id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=f.id AND a.grantee=0 AND a.privilege_type='EXECUTE') FROM f
 UNION ALL SELECT 'ATOMIC FUNCTION PRIVATE',atomic_id IS NOT NULL AND NOT coalesce(has_function_privilege('service_role',atomic_id,'EXECUTE'),true) FROM f
 UNION ALL SELECT 'DEBIT FUNCTION PRIVATE',debit_id IS NOT NULL AND NOT coalesce(has_function_privilege('service_role',debit_id,'EXECUTE'),true) FROM f
 UNION ALL SELECT 'CREDIT BRIDGE PRIVATE',bridge_id IS NOT NULL AND NOT coalesce(has_function_privilege('service_role',bridge_id,'EXECUTE'),true) FROM f
 UNION ALL SELECT 'RPC OWNER CAN EXECUTE INTERNAL ATOMIC FUNCTION',coalesce((SELECT has_function_privilege(proowner, f.atomic_id,'EXECUTE') FROM pg_proc WHERE oid=f.id),false) FROM f
 UNION ALL SELECT 'RPC OWNER BYPASSES FORCED RLS',coalesce((SELECT r.rolsuper OR r.rolbypassrls FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner WHERE p.oid=f.id),false) FROM f
 UNION ALL SELECT 'REFERRAL STILL DISABLED',coalesce((SELECT NOT enabled FROM public.shadow_referral_policy_v1 WHERE id=1),false)
)
SELECT test,CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS status FROM checks
UNION ALL SELECT 'ATOMIC TRANSFER / REPLAY / ROLLBACK ON STAGING','MANUAL_REQUIRED'
UNION ALL SELECT 'PAID FUNDING PROVENANCE / CANONICAL EPISODE ACCOUNTING','MANUAL_REQUIRED'
ORDER BY test;
