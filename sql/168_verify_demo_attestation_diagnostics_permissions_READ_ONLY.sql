SELECT role_name, NOT has_function_privilege(role_name,'public.binance_bot_demo_attestation_diagnostics(uuid)','EXECUTE') AS blocked
FROM (VALUES ('anon'),('authenticated'),('service_role')) AS roles(role_name);
