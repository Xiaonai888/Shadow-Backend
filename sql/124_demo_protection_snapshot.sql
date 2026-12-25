-- Phase 08 / second additive batch. STAGING ONLY, requires 069/073/085/098/101/107/113/114/119.
-- Single read-only MVCC snapshot of existing tables. No new state, no arming, no reservation.
BEGIN;
CREATE FUNCTION public.binance_bot_demo_protection_snapshot(
  p_account uuid, p_entry text, p_symbol text
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH snapshot AS (
    SELECT d.reservation_id, d.account_id, d.symbol,
      d.entry_price, d.stop_price, d.target_price, s.quantity,
      s.last_trade_id, s.last_executed_at,
      c.exit_reservation_id, h.remaining_quantity,
      CASE
        -- Claims survive reboots. A closed, finalized claim stays closed.
        WHEN c.entry_reservation_id IS NOT NULL AND
          (c.account_id IS DISTINCT FROM d.account_id OR c.symbol IS DISTINCT FROM d.symbol)
          THEN 'BINDING_MISMATCH'
        WHEN c.exit_reservation_id IS NOT NULL THEN
          CASE WHEN er.state = 'RECONCILED' AND er.side = 'SELL'
                    AND h.remaining_quantity = 0 THEN 'EXIT_FINALIZED'
               WHEN er.state IN ('RESERVED','UNKNOWN') AND er.side = 'SELL' THEN 'EXIT_PENDING'
               ELSE 'EXIT_RECONCILIATION_REQUIRED' END
        WHEN r.id IS NULL OR r.side <> 'BUY' THEN 'BINDING_MISMATCH'
        WHEN r.state <> 'RECONCILED' THEN 'ENTRY_PENDING'
        WHEN s.reservation_id IS NULL THEN 'NOT_BOUND'
        WHEN p.account_id IS NULL OR p.quote_asset <> 'USDT'
          OR p.base_asset || p.quote_asset <> d.symbol
          OR p.quantity <= 0 OR p.quantity <> s.quantity
          OR p.last_trade_id IS DISTINCT FROM s.last_trade_id
          OR p.last_executed_at IS DISTINCT FROM s.last_executed_at
          OR NOT pg_catalog.isfinite(s.last_executed_at)
          OR s.last_executed_at > pg_catalog.now()
          OR pg_catalog.now() - s.last_executed_at > interval '30 days'
          OR NOT (d.stop_price > 0 AND d.stop_price < d.entry_price AND d.target_price > d.entry_price)
          THEN 'BINDING_MISMATCH'
        WHEN s.armed_trade_id IS NULL OR s.armed_executed_at IS NULL
          OR s.armed_trade_id IS DISTINCT FROM s.last_trade_id
          OR s.armed_executed_at IS DISTINCT FROM s.last_executed_at
          THEN 'REARM_REQUIRED'
        WHEN NOT EXISTS (
          SELECT 1 FROM public.binance_bot_active_account a
          JOIN public.binance_bot_accounts b ON b.id = a.account_id
          JOIN public.binance_bot_demo_control dc ON dc.account_id = b.id
          WHERE a.singleton AND b.id = p_account AND b.connected
            AND b.credentials IS NOT NULL AND dc.enabled
        ) OR EXISTS (
          SELECT 1 FROM public.binance_bot_order_reservations pending
          WHERE pending.state IN ('RESERVED','UNKNOWN')
        ) THEN 'CONTROL_BLOCKED'
        ELSE 'ARMED_SNAPSHOT'
      END AS status
    FROM public.binance_bot_protective_drafts d
    LEFT JOIN public.binance_bot_order_reservations r
      ON r.id = d.reservation_id AND r.account_id = d.account_id AND r.symbol = d.symbol
    LEFT JOIN public.binance_bot_protective_state s
      ON s.reservation_id = d.reservation_id AND s.account_id = d.account_id AND s.symbol = d.symbol
    LEFT JOIN public.binance_bot_positions p
      ON p.account_id = d.account_id AND p.symbol = d.symbol
    LEFT JOIN public.binance_bot_protective_exit_claims c
      ON c.entry_reservation_id = d.reservation_id
    LEFT JOIN public.binance_bot_order_reservations er
      ON er.id = c.exit_reservation_id AND er.account_id = c.account_id AND er.symbol = c.symbol
    LEFT JOIN public.binance_bot_protective_exit_history h
      ON h.exit_reservation_id = c.exit_reservation_id
      AND h.entry_reservation_id = d.reservation_id AND h.account_id = d.account_id
    WHERE d.account_id = p_account AND d.reservation_id = p_entry AND d.symbol = p_symbol
      AND p_entry ~ '^shd_[0-9a-f]{32}$' AND p_symbol ~ '^[A-Z0-9]{2,16}USDT$'
  )
  SELECT pg_catalog.jsonb_build_object(
    'accountId', p_account::text, 'reservationId', p_entry, 'symbol', p_symbol,
    'mode', 'SPOT_DEMO', 'researchOnly', true, 'executionAllowed', false,
    'at', pg_catalog.floor(extract(epoch FROM pg_catalog.statement_timestamp()) * 1000)::bigint,
    'status', CASE WHEN p_account IS NULL OR p_entry IS NULL OR p_symbol IS NULL
      OR p_entry !~ '^shd_[0-9a-f]{32}$' OR p_symbol !~ '^[A-Z0-9]{2,16}USDT$'
      THEN 'INVALID_SCOPE' ELSE COALESCE((SELECT status FROM snapshot), 'NOT_FOUND') END
  ) || COALESCE((
    SELECT CASE WHEN status = 'ARMED_SNAPSHOT' THEN pg_catalog.jsonb_build_object(
      'entryPrice', entry_price::text, 'stopPrice', stop_price::text,
      'takeProfitPrice', target_price::text, 'quantity', quantity::text,
      'lastTradeId', last_trade_id::text, 'lastExecutedAt', last_executed_at)
    ELSE '{}'::jsonb END FROM snapshot
  ), '{}'::jsonb);
$$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_protection_snapshot(uuid,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.binance_bot_demo_protection_snapshot(uuid,text,text)
  TO service_role;
COMMIT;
-- No daily-loss / source-fill / execution review is performed by this read.
-- SQL 119 remains the only authoritative protective exit reservation RPC.
