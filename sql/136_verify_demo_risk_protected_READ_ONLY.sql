SELECT has_function_privilege('anon','public.binance_bot_reserve_demo_risk_protected(uuid,text,text,numeric,numeric,numeric,numeric)','EXECUTE') AS anon_can_execute,
 has_function_privilege('authenticated','public.binance_bot_reserve_demo_risk_protected(uuid,text,text,numeric,numeric,numeric,numeric)','EXECUTE') AS authenticated_can_execute,
 has_function_privilege('service_role','public.binance_bot_reserve_demo_risk_protected(uuid,text,text,numeric,numeric,numeric,numeric)','EXECUTE') AS service_can_execute;
