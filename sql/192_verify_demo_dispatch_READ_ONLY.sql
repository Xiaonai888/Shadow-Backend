WITH f AS (SELECT to_regprocedure('public.binance_bot_claim_demo_dispatch(uuid,text)') AS oid)
SELECT oid IS NOT NULL AS function_exists,
 coalesce(NOT has_function_privilege('anon',oid,'EXECUTE'),false) AS anon_denied,
 coalesce(NOT has_function_privilege('authenticated',oid,'EXECUTE'),false) AS authenticated_denied,
 coalesce(has_function_privilege('service_role',oid,'EXECUTE'),false) AS service_allowed,
 coalesce((SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.binance_bot_demo_dispatch_claim')),false) AS rls_enabled,
 NOT has_table_privilege('service_role','public.binance_bot_demo_dispatch_claim','DELETE') AS delete_denied FROM f;
