-- Stage 195: read-only installation + permissions; does not settle an order.
-- Uses regprocedure/regclass safely when the migration is not installed.
WITH objects AS (
 SELECT to_regclass('public.binance_bot_partial_buy_settlements') AS receipt,
  to_regprocedure('public.binance_bot_settle_partial_buy(uuid,text)') AS settlement,
  to_regprocedure('public.binance_bot_verify_full_position_order(uuid,text)') AS full_check,
  to_regprocedure('public.binance_bot_verify_settled_partial_buy(uuid,text)') AS partial_check,
  to_regprocedure('public.binance_bot_verify_position_order(uuid,text)') AS original_check
)
SELECT
 receipt IS NOT NULL AS table_exists,
 settlement IS NOT NULL AS settlement_exists,
 full_check IS NOT NULL AS original_verifier_preserved,
 partial_check IS NOT NULL AS partial_receipt_verifier_exists,
 COALESCE(NOT pg_catalog.has_function_privilege('service_role',settlement,'EXECUTE'),false)
  AS service_settlement_disabled,
 COALESCE(NOT pg_catalog.has_function_privilege('anon',settlement,'EXECUTE'),false)
  AS anon_denied,
 COALESCE(NOT pg_catalog.has_function_privilege('authenticated',settlement,'EXECUTE'),false)
  AS authenticated_denied,
 COALESCE(NOT pg_catalog.has_table_privilege('service_role',receipt,'INSERT'),false)
  AS receipt_write_denied,
 COALESCE((SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid=receipt),false)
  AS receipt_rls,
 COALESCE(
  pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(full_check),
    'a.qty=r.quantity'
  ) > 0, false
)
  AS full_quantity_guard_preserved,
 COALESCE(
  pg_catalog.strpos(
    pg_catalog.pg_get_functiondef(original_check),
    'binance_bot_verify_settled_partial_buy'
  ) > 0, false
)
  AS original_verifier_in_place
FROM objects;
