WITH o AS (SELECT to_regclass('public.binance_bot_partial_sell_settlements') AS receipt,
 to_regprocedure('public.binance_bot_settle_partial_sell(uuid,text)') AS settlement,
 to_regprocedure('public.binance_bot_verify_settled_partial_sell(uuid,text)') AS verifier)
SELECT receipt IS NOT NULL AS receipt_exists, settlement IS NOT NULL AS settlement_exists,
 verifier IS NOT NULL AS verifier_exists,
 COALESCE(NOT has_function_privilege('service_role',settlement,'EXECUTE'),false) AS service_disabled,
 COALESCE(NOT has_function_privilege('anon',settlement,'EXECUTE'),false) AS anon_denied,
 COALESCE(NOT has_function_privilege('authenticated',settlement,'EXECUTE'),false) AS authenticated_denied,
 COALESCE(NOT has_table_privilege('service_role',receipt,'INSERT'),false) AS receipt_write_denied,
 COALESCE((SELECT relrowsecurity FROM pg_class WHERE oid=receipt),false) AS receipt_rls FROM o;
