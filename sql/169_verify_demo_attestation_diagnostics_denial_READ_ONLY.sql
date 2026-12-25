WITH d AS (SELECT public.binance_bot_demo_attestation_diagnostics(NULL::uuid) AS v)
SELECT v->>'status'='INVALID_SCOPE' AS invalid_scope,
 v->'complete'='false'::jsonb AS incomplete,
 v->'executionAllowed'='false'::jsonb AS execution_blocked FROM d;
