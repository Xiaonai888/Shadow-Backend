-- Stage 197: read-only install, permission and fail-closed invariant checks.
-- Returns flags, never invokes settlement functions or writes to a table.
WITH objects AS (
 SELECT
  to_regprocedure('public.binance_bot_settle_terminal_partial(uuid,text)') AS settlement,
  to_regprocedure('public.binance_bot_verify_position_order(uuid,text)') AS position_verifier,
  to_regprocedure('public.binance_bot_settle_partial_buy(uuid,text)') AS buy_settlement,
  to_regprocedure('public.binance_bot_settle_partial_sell(uuid,text)') AS sell_settlement
), definition AS (
 SELECT *, COALESCE(pg_get_functiondef(position_verifier),'') AS verifier_sql,
 COALESCE(pg_get_functiondef(settlement),'') AS settlement_sql FROM objects
)
SELECT
 settlement IS NOT NULL AS installed,
 position_verifier IS NOT NULL AS original_verifier_preserved,
 buy_settlement IS NOT NULL AND sell_settlement IS NOT NULL AS side_dependencies_exist,
 COALESCE(NOT has_function_privilege('service_role',settlement,'EXECUTE'),false) AS service_disabled,
 COALESCE(NOT has_function_privilege('anon',settlement,'EXECUTE'),false) AS anon_denied,
 COALESCE(NOT has_function_privilege('authenticated',settlement,'EXECUTE'),false) AS authenticated_denied,
 COALESCE(strpos(verifier_sql,'binance_bot_verify_full_position_order')>0,false) AS full_guard,
 COALESCE(strpos(verifier_sql,'binance_bot_verify_settled_partial_buy')>0,false) AS buy_guard,
 COALESCE(strpos(verifier_sql,'binance_bot_verify_settled_partial_sell')=0,false) AS sell_release_not_enabled,
 COALESCE(strpos(settlement_sql,'binance_bot_verify_terminal_partial_ledger')>0,false) AS partial_ledger_guard,
 COALESCE(strpos(settlement_sql,'binance_bot_settle_partial_buy')>0,false) AS buy_dispatch_present,
 COALESCE(strpos(settlement_sql,'binance_bot_settle_partial_sell')=0,false) AS sell_dispatch_not_enabled
FROM definition;
