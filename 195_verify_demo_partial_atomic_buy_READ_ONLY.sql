-- Read-only installation checks. Does not exercise settlement or exchange.
SELECT to_regprocedure('public.binance_bot_settle_partial_buy(uuid,text)') IS NOT NULL AS settlement_exists,
 to_regprocedure('public.binance_bot_verify_full_position_order(uuid,text)') IS NOT NULL AS original_verifier_preserved,
 NOT has_function_privilege('service_role','public.binance_bot_settle_partial_buy(uuid,text)','EXECUTE') AS service_settlement_disabled,
 NOT has_function_privilege('anon','public.binance_bot_settle_partial_buy(uuid,text)','EXECUTE') AS anon_denied,
 NOT has_function_privilege('authenticated','public.binance_bot_settle_partial_buy(uuid,text)','EXECUTE') AS authenticated_denied,
 NOT has_table_privilege('service_role','public.binance_bot_partial_buy_settlements','INSERT') AS receipt_write_denied,
 (SELECT relrowsecurity FROM pg_class WHERE oid='public.binance_bot_partial_buy_settlements'::regclass) AS receipt_rls;
