WITH f AS (SELECT to_regprocedure('public.binance_bot_settle_terminal_partial(uuid,text)') AS dispatcher, to_regprocedure('public.binance_bot_verify_pending_partial_sell_receipt(uuid,text)') AS receipt, to_regprocedure('public.binance_bot_verify_position_order(uuid,text)') AS verifier)
SELECT dispatcher IS NOT NULL AS installed, receipt IS NOT NULL AS receipt_guard,
COALESCE(NOT has_function_privilege('service_role',dispatcher,'EXECUTE'),false) AS service_disabled,
COALESCE(NOT has_function_privilege('anon',dispatcher,'EXECUTE'),false) AS anon_denied,
COALESCE(NOT has_function_privilege('authenticated',dispatcher,'EXECUTE'),false) AS authenticated_denied,
COALESCE(strpos(pg_get_functiondef(verifier),'binance_bot_verify_full_position_order')>0,false) AS full_guard,
COALESCE(strpos(pg_get_functiondef(verifier),'binance_bot_verify_settled_partial_buy')>0,false) AS buy_guard,
COALESCE(strpos(pg_get_functiondef(verifier),'binance_bot_verify_pending_partial_sell_receipt')>0,false) AS sell_receipt_guard,
COALESCE(strpos(pg_get_functiondef(dispatcher),'PARTIAL_SELL_HISTORY_FAILED')>0,false) AS history_postcheck FROM f;
