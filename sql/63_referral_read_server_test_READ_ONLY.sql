WITH f AS (SELECT to_regprocedure('public.shadow_referral_read_server_v1(text,uuid,integer,text,text,text)') AS oid)
SELECT test,status FROM (
 SELECT 'READ_RPC_EXISTS' test,CASE WHEN oid IS NOT NULL THEN 'PASS' ELSE 'FAIL' END status FROM f
 UNION ALL SELECT 'SECURITY_DEFINER',CASE WHEN EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=f.oid AND p.prosecdef AND 'search_path=pg_catalog'=ANY(p.proconfig)) THEN 'PASS' ELSE 'FAIL' END FROM f
 UNION ALL SELECT 'SERVICE_ROLE_ONLY',CASE WHEN oid IS NOT NULL AND has_function_privilege('service_role',oid,'EXECUTE') AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=f.oid AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN 'PASS' ELSE 'FAIL' END FROM f
 UNION ALL SELECT 'POLICY_DISABLED',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND enabled=false) THEN 'PASS' ELSE 'FAIL' END
 UNION ALL SELECT 'AUTHENTICATED_HTTP / READ_RPC_RUNTIME','MANUAL_REQUIRED'
) x ORDER BY test;
