-- Metadata checks only; no test user, session, order or wallet writes.
WITH tables(name) AS (VALUES ('shadow_seller_guest_sessions_v1'),('shadow_seller_guest_touches_v1')),
functions(signature) AS (VALUES ('public.shadow_seller_remember_guest_v1(text,timestamptz,uuid,uuid,boolean)'),('public.shadow_seller_claim_guest_v1(text,uuid,uuid,text,boolean)'),('public.shadow_seller_purge_guests_v1(integer)')),
roles(role_name) AS (VALUES ('anon'),('authenticated'),('service_role')),
checks AS (
 SELECT name||' exists + forced RLS' AS test,coalesce(c.relrowsecurity AND c.relforcerowsecurity,false) AS passed FROM tables LEFT JOIN pg_class c ON c.oid=to_regclass('public.'||name)
 UNION ALL
 SELECT name||' no access: '||role_name,coalesce(NOT (has_table_privilege(role_name,to_regclass('public.'||name),'SELECT') OR has_table_privilege(role_name,to_regclass('public.'||name),'INSERT') OR has_table_privilege(role_name,to_regclass('public.'||name),'UPDATE') OR has_table_privilege(role_name,to_regclass('public.'||name),'DELETE')),false) FROM tables CROSS JOIN roles
 UNION ALL
 SELECT signature||' internal invoker',coalesce(NOT p.prosecdef AND 'search_path=pg_catalog'=ANY(p.proconfig),false) FROM functions LEFT JOIN pg_proc p ON p.oid=to_regprocedure(signature)
 UNION ALL
 SELECT signature||' no execute: '||role_name,coalesce(NOT has_function_privilege(role_name,to_regprocedure(signature),'EXECUTE'),false) FROM functions CROSS JOIN roles
 UNION ALL
 SELECT 'existing click function',to_regprocedure('public.shadow_seller_record_click_v1(uuid,uuid,uuid,text,boolean)') IS NOT NULL
 UNION ALL
 SELECT 'seller policy remains disabled',coalesce((SELECT NOT enabled FROM public.shadow_seller_policy_v1 WHERE id=1),false)
)
SELECT test,CASE WHEN passed THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY test;
