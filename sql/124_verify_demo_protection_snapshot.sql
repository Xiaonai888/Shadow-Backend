-- STAGING ONLY. Read-only verification; every column must be true.
-- Requires successful application of 124 and the existing protective migrations.
WITH fn AS (
 SELECT p.oid, p.provolatile, p.prosecdef, p.proconfig
 FROM pg_catalog.pg_proc p
 WHERE p.oid = to_regprocedure('public.binance_bot_demo_protection_snapshot(uuid,text,text)')
)
SELECT
 EXISTS(SELECT 1 FROM fn) AS exists_ok,
 COALESCE((SELECT provolatile = 's' AND NOT prosecdef FROM fn),false) AS stable_invoker,
 COALESCE((SELECT proconfig @> ARRAY['search_path=""'] FROM fn),false) AS empty_search_path,
 COALESCE((SELECT NOT pg_catalog.has_function_privilege('anon',oid,'EXECUTE') FROM fn),false) AS anon_denied,
 COALESCE((SELECT NOT pg_catalog.has_function_privilege('authenticated',oid,'EXECUTE') FROM fn),false) AS authenticated_denied,
 COALESCE((SELECT pg_catalog.has_function_privilege('service_role',oid,'EXECUTE') FROM fn),false) AS service_role_allowed,
 (public.binance_bot_demo_protection_snapshot(NULL,NULL,NULL)->>'status') = 'INVALID_SCOPE' AS invalid_scope_denied,
 (public.binance_bot_demo_protection_snapshot(NULL,NULL,NULL)->'executionAllowed') = 'false'::jsonb AS never_execution_permit;
-- Run as service_role (or the isolated staging owner). Add staged test fixtures for
-- armed/bound, pending exits, closed exits, stale revisions, and account isolation
-- before any runtime wiring. Do not modify production data to test this function.
