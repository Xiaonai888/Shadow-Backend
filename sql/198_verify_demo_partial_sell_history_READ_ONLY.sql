WITH x AS (SELECT to_regprocedure('public.binance_bot_verify_settled_partial_sell(uuid,text)') AS f,to_regprocedure('public.binance_bot_verify_position_order(uuid,text)') AS v,to_regprocedure('public.binance_bot_settle_terminal_partial(uuid,text)') AS s)
SELECT f IS NOT NULL AS installed,
COALESCE(strpos(pg_get_functiondef(f),'binance_bot_protective_exit_history')>0,false) AS history_required,
COALESCE(strpos(pg_get_functiondef(f),'binance_bot_protective_exit_claims')=0,false) AS no_claim_fallback,
COALESCE(strpos(pg_get_functiondef(v),'binance_bot_verify_settled_partial_sell')=0,false) AS sell_release_blocked,
COALESCE(NOT has_function_privilege('service_role',s,'EXECUTE'),false) AS dispatcher_disabled,
COALESCE(NOT has_function_privilege('anon',f,'EXECUTE'),false) AS anon_denied,
COALESCE(NOT has_function_privilege('authenticated',f,'EXECUTE'),false) AS authenticated_denied FROM x;
