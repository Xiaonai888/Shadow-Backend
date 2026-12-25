SELECT to_regclass('public.binance_bot_research_policy') IS NOT NULL AS storage_exists,
 to_regprocedure('public.binance_bot_read_research_policy(uuid)') IS NOT NULL AS rpc_exists;
SELECT has_function_privilege('anon','public.binance_bot_read_research_policy(uuid)','EXECUTE') AS anon_can_read,
 has_function_privilege('authenticated','public.binance_bot_read_research_policy(uuid)','EXECUTE') AS user_can_read,
 has_function_privilege('service_role','public.binance_bot_read_research_policy(uuid)','EXECUTE') AS service_can_read;
SELECT public.binance_bot_read_research_policy(NULL::uuid) IS NULL AS null_scope_denied;
