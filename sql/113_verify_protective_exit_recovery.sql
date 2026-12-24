SELECT to_regclass('public.binance_bot_protective_exit_history') IS NOT NULL AS history_exists,
 to_regprocedure('public.binance_bot_finalize_protective_exit(uuid,text)') IS NOT NULL AS function_exists,
 NOT has_function_privilege('anon','public.binance_bot_finalize_protective_exit(uuid,text)','EXECUTE') AS anon_denied,
 NOT has_function_privilege('authenticated','public.binance_bot_finalize_protective_exit(uuid,text)','EXECUTE') AS authenticated_denied,
 has_function_privilege('service_role','public.binance_bot_finalize_protective_exit(uuid,text)','EXECUTE') AS service_role_allowed;
