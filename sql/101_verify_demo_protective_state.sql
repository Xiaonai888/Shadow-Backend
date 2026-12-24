SELECT has_table_privilege('service_role','public.binance_bot_protective_state','SELECT') AS service_read,
 NOT has_table_privilege('service_role','public.binance_bot_protective_state','INSERT,UPDATE,DELETE') AS direct_write_blocked,
 NOT has_table_privilege('authenticated','public.binance_bot_protective_state','SELECT') AS authenticated_blocked,
 NOT has_table_privilege('anon','public.binance_bot_protective_state','SELECT') AS anon_blocked;
SELECT p.prosecdef AS security_definer, EXISTS(SELECT 1 FROM unnest(p.proconfig) c(v) WHERE v IN ('search_path=','search_path=""')) AS empty_search_path,
 has_function_privilege('service_role',p.oid,'EXECUTE') AS service_call,
 NOT has_function_privilege('anon',p.oid,'EXECUTE') AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AS public_blocked
 FROM pg_proc p WHERE p.oid=to_regprocedure('public.binance_bot_bind_protective_state(uuid,text)');
