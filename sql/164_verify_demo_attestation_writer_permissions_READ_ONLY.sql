SELECT p.proname, NOT p.prosecdef AS invoker_only,
 NOT has_function_privilege('anon',p.oid,'EXECUTE') AS anon_blocked,
 NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_blocked,
 NOT has_function_privilege('service_role',p.oid,'EXECUTE') AS runtime_blocked
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.oid IN (to_regprocedure('public.binance_bot_demo_attestation_owner_write(uuid,bigint,jsonb)'),to_regprocedure('public.binance_bot_demo_attestation_owner_clear(uuid,bigint)'));
