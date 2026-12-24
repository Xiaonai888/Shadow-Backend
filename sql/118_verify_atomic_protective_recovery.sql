-- Staging metadata and grants only. Does not mutate business data.
SELECT
 to_regprocedure('public.binance_bot_release_and_continue_protective(uuid,text)') IS NOT NULL AS function_exists,
 NOT has_function_privilege('anon','public.binance_bot_release_and_continue_protective(uuid,text)','EXECUTE') AS anon_denied,
 NOT has_function_privilege('authenticated','public.binance_bot_release_and_continue_protective(uuid,text)','EXECUTE') AS authenticated_denied,
 has_function_privilege('service_role','public.binance_bot_release_and_continue_protective(uuid,text)','EXECUTE') AS service_role_allowed,
 to_regprocedure('public.binance_bot_release_verified_order(uuid,text)') IS NOT NULL AS original_release_preserved,
 to_regprocedure('public.binance_bot_bind_protective_state(uuid,text)') IS NOT NULL AS bind_function_preserved,
 to_regprocedure('public.binance_bot_arm_protective_revision(uuid,text)') IS NOT NULL AS arm_function_preserved,
 to_regprocedure('public.binance_bot_finalize_protective_exit(uuid,text)') IS NOT NULL AS finalize_function_preserved;
