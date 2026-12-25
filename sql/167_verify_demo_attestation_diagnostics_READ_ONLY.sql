SELECT to_regprocedure('public.binance_bot_demo_attestation_diagnostics(uuid)') IS NOT NULL AS installed,
       NOT prosecdef AS invoker_only, provolatile='s' AS stable_read
FROM pg_proc WHERE oid=to_regprocedure('public.binance_bot_demo_attestation_diagnostics(uuid)');
