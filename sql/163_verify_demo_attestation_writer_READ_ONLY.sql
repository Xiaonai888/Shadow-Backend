SELECT to_regprocedure('public.binance_bot_demo_attestation_owner_write(uuid,bigint,jsonb)') IS NOT NULL AS writer_ready,
 to_regprocedure('public.binance_bot_demo_attestation_owner_clear(uuid,bigint)') IS NOT NULL AS clear_ready;
