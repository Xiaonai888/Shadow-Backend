SELECT has_function_privilege('anon','public.binance_bot_demo_risk_inventory(uuid)','EXECUTE') AS anon_can_execute,
 has_function_privilege('authenticated','public.binance_bot_demo_risk_inventory(uuid)','EXECUTE') AS authenticated_can_execute,
 has_function_privilege('service_role','public.binance_bot_demo_risk_inventory(uuid)','EXECUTE') AS service_can_execute,
 public.binance_bot_demo_risk_inventory(NULL) IS NULL AS null_scope_rejected;
