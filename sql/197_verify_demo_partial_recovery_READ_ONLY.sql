WITH x AS (SELECT to_regprocedure('public.binance_bot_settle_terminal_partial(uuid,text)') AS f, to_regprocedure('public.binance_bot_verify_position_order(uuid,text)') AS v)
SELECT f IS NOT NULL AS installed,
COALESCE(NOT has_function_privilege('service_role',f,'EXECUTE'),false) AS service_disabled,
COALESCE(NOT has_function_privilege('anon',f,'EXECUTE'),false) AS anon_denied,
COALESCE(NOT has_function_privilege('authenticated',f,'EXECUTE'),false) AS authenticated_denied,
COALESCE(strpos(pg_get_functiondef(v),'binance_bot_verify_full_position_order')>0,false) AS full_guard,
COALESCE(strpos(pg_get_functiondef(v),'binance_bot_verify_settled_partial_buy')>0,false) AS buy_guard,
COALESCE(strpos(pg_get_functiondef(v),'binance_bot_verify_settled_partial_sell')>0,false) AS sell_guard FROM x;
