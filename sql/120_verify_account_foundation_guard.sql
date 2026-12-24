SELECT to_regprocedure('public.binance_bot_add_account(uuid,text,text)') IS NOT NULL AS rpc_exists,
 NOT has_function_privilege('anon','public.binance_bot_add_account(uuid,text,text)','EXECUTE') AS anon_denied,
 NOT has_function_privilege('authenticated','public.binance_bot_add_account(uuid,text,text)','EXECUTE') AS authenticated_denied,
 has_function_privilege('service_role','public.binance_bot_add_account(uuid,text,text)','EXECUTE') AS service_role_allowed,
 EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.binance_bot_accounts'::regclass AND tgname='binance_guard_change' AND tgenabled IN ('O','A')) AS existing_guard_enabled,
 (SELECT count(*) FROM public.binance_bot_accounts)<=10 AS account_limit_valid;
