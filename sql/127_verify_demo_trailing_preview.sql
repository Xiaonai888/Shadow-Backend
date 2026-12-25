-- Read-only staging audit. Does not call the writer.
WITH f AS (SELECT to_regprocedure('public.binance_bot_record_trailing_preview(uuid,text,text,text,timestamptz,numeric,timestamptz)') AS oid)
SELECT oid IS NOT NULL AS function_exists,
 to_regclass('public.binance_bot_demo_trailing_preview') IS NOT NULL AS table_exists,
 coalesce(NOT has_function_privilege('anon',oid,'EXECUTE'),false) AS anon_denied,
 coalesce(NOT has_function_privilege('authenticated',oid,'EXECUTE'),false) AS authenticated_denied,
 coalesce(has_function_privilege('service_role',oid,'EXECUTE'),false) AS service_allowed,
 coalesce((SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.binance_bot_demo_trailing_preview')),false) AS rls_enabled
FROM f;
