-- Read-only audit on STAGING, no secrets or account IDs emitted.
-- A stale armed marker is expected after a partial exit and MUST NOT be
-- interpreted as an error or automatically re-armed by this audit.
SELECT
 count(*) AS protective_bindings,
 count(*) FILTER (WHERE armed_trade_id IS NULL OR armed_executed_at IS NULL) AS unarmed_bindings,
 count(*) FILTER (WHERE armed_trade_id IS NOT NULL AND armed_executed_at IS NOT NULL
  AND (armed_trade_id IS DISTINCT FROM last_trade_id
   OR armed_executed_at IS DISTINCT FROM last_executed_at)) AS stale_armed_bindings,
 count(*) FILTER (WHERE armed_trade_id=last_trade_id AND armed_executed_at=last_executed_at) AS current_armed_bindings
FROM public.binance_bot_protective_state;

-- Claims must reference an existing binding. Any non-zero count requires a
-- manual investigation before enabling execution or recovery opt-ins.
SELECT count(*) AS claims_with_missing_binding
FROM public.binance_bot_protective_exit_claims c
LEFT JOIN public.binance_bot_protective_state s
 ON s.reservation_id=c.entry_reservation_id AND s.account_id=c.account_id
WHERE s.reservation_id IS NULL;
