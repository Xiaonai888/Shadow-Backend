SELECT to_regprocedure('public.binance_bot_arm_protective_revision(uuid,text)') IS NOT NULL AS function_exists,
 (SELECT count(*)=2 FROM information_schema.columns WHERE table_schema='public' AND table_name='binance_bot_protective_state' AND column_name IN ('armed_trade_id','armed_executed_at')) AS revision_fields_present,
 NOT has_function_privilege('anon','public.binance_bot_arm_protective_revision(uuid,text)','EXECUTE') AS anon_denied,
 NOT has_function_privilege('authenticated','public.binance_bot_arm_protective_revision(uuid,text)','EXECUTE') AS authenticated_denied,
 has_function_privilege('service_role','public.binance_bot_arm_protective_revision(uuid,text)','EXECUTE') AS service_role_allowed;
