SELECT p.oid::regprocedure AS rpc, p.prosecdef AS security_definer,
 has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
 has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
 has_function_privilege('service_role',p.oid,'EXECUTE') AS service_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('binance_bot_demo_portfolio_evidence','binance_bot_demo_reserved_risk_evidence');
SELECT has_table_privilege('service_role','public.binance_bot_demo_risk_quotes','INSERT') AS service_can_insert,
 has_table_privilege('service_role','public.binance_bot_demo_risk_quotes','UPDATE') AS service_can_update;
