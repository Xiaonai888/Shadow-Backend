SELECT has_table_privilege('service_role','public.binance_bot_demo_portfolio_limits','INSERT') AS service_can_insert,
 has_table_privilege('service_role','public.binance_bot_demo_portfolio_limits','UPDATE') AS service_can_update,
 has_function_privilege('anon','public.binance_bot_demo_atomic_risk_check(uuid,text,numeric)','EXECUTE') AS anon_can_execute,
 public.binance_bot_demo_atomic_risk_check(NULL,NULL,NULL) AS invalid_scope_allowed;
