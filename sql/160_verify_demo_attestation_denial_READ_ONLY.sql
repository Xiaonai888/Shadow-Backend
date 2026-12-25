SELECT public.binance_bot_demo_inventory_match(NULL::uuid) IS FALSE AS missing_scope_denied,
 public.binance_bot_demo_attestation_status(NULL::uuid)->'complete' = 'false'::jsonb AS incomplete,
 public.binance_bot_demo_attestation_status(NULL::uuid)->'executionAllowed' = 'false'::jsonb AS execution_denied;
