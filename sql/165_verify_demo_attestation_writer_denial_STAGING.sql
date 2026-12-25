-- Owner-only staging test; invalid inputs, rollback regardless of outcome.
BEGIN;
SELECT NOT public.binance_bot_demo_attestation_owner_write(NULL,0,'[]'::jsonb) AS null_scope_denied,
 NOT public.binance_bot_demo_attestation_owner_write('00000000-0000-0000-0000-000000000000',0,'[]'::jsonb) AS stale_denied,
 NOT public.binance_bot_demo_attestation_owner_write('00000000-0000-0000-0000-000000000000',0,'{}'::jsonb) AS malformed_denied,
 NOT public.binance_bot_demo_attestation_owner_clear(NULL,0) AS null_clear_denied;
ROLLBACK;
