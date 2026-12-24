-- STAGING ONLY / read-only catalog verification, not a functional trading test.
SELECT
  p.oid IS NOT NULL AS function_exists,
  pg_get_function_result(p.oid) LIKE '%state text%quantity text%' AS evidence_fields_present,
  pg_get_functiondef(p.oid) LIKE '%LIMIT 2%' AS bounded_pending_rows,
  NOT has_function_privilege('anon',p.oid,'EXECUTE') AS anon_denied,
  NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_denied,
  has_function_privilege('service_role',p.oid,'EXECUTE') AS service_role_allowed
FROM pg_proc p
JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname='binance_bot_pending_order'
AND pg_get_function_identity_arguments(p.oid)='';
