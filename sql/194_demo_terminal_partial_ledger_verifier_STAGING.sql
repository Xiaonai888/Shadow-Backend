-- No.08 / STAGING ONLY: read-only terminal partial-fill ledger evidence.
-- Install AFTER SQL 073, 079, 111 and 139. This function does NOT permit
-- releasing an unresolved reservation, arming protection or making new orders.
-- Existing SQL 139 full-fill-only verification and SQL 075/118 remain unchanged.
BEGIN;
DO $$
BEGIN
  IF to_regclass('public.binance_bot_fill_summaries') IS NULL
    OR to_regclass('public.binance_bot_position_events') IS NULL
    OR to_regclass('public.binance_bot_order_reservations') IS NULL
    OR to_regprocedure('public.binance_bot_verify_position_order(uuid,text)') IS NULL
  THEN RAISE EXCEPTION 'PARTIAL_LEDGER_DEPENDENCIES_MISSING'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.binance_bot_verify_terminal_partial_ledger(
  p_account uuid, p_reservation text
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.binance_bot_order_reservations r
    JOIN public.binance_bot_fill_summaries s
      ON s.reservation_id = r.id AND s.account_id = r.account_id
    JOIN public.binance_bot_positions p
      ON p.account_id=r.account_id AND p.symbol=r.symbol
    CROSS JOIN LATERAL (
      SELECT e.trade_id,e.executed_at
      FROM public.binance_bot_position_events e
      WHERE e.reservation_id=r.id AND e.account_id=r.account_id
        AND e.symbol=r.symbol AND e.side=r.side
      ORDER BY e.executed_at DESC,e.trade_id DESC LIMIT 1
    ) newest
    CROSS JOIN LATERAL (
      SELECT count(*)::bigint AS event_count,
        COALESCE(jsonb_agg(e.trade_id::text ORDER BY e.trade_id::text),'[]'::jsonb) AS ids,
        COALESCE(sum(e.quantity),0)::numeric AS qty,
        COALESCE(sum(e.quote_quantity),0)::numeric AS quote_qty,
        COALESCE(sum(CASE WHEN e.commission_asset=left(r.symbol,length(r.symbol)-4)
          THEN e.commission ELSE 0 END),0)::numeric AS base_fee,
        COALESCE((
          SELECT jsonb_object_agg(f.commission_asset,
            to_char(f.total,'FM999999999999999999999999999999999999990.000000000000000000'))
          FROM (
            SELECT x.commission_asset, sum(x.commission) AS total
            FROM public.binance_bot_position_events x
            WHERE x.reservation_id=r.id AND x.account_id=r.account_id
            GROUP BY x.commission_asset
          ) f
        ),'{}'::jsonb) AS fees
      FROM public.binance_bot_position_events e
      WHERE e.reservation_id=r.id AND e.account_id=r.account_id
        AND e.symbol=r.symbol AND e.side=r.side
    ) a
    WHERE p_account IS NOT NULL
      AND p_reservation ~ '^shd_[0-9a-f]{32}$'
      AND r.id=p_reservation AND r.account_id=p_account
      AND r.state IN ('RESERVED','UNKNOWN')
      AND r.symbol ~ '^[A-Z0-9]{2,16}USDT$'
      AND r.side IN ('BUY','SELL')
      AND p.base_asset || p.quote_asset=r.symbol AND p.quote_asset='USDT'
      AND p.last_trade_id=newest.trade_id
      AND p.last_executed_at=newest.executed_at
      AND (r.side='SELL' OR (a.base_fee<a.qty AND p.quantity>=a.qty-a.base_fee))
      AND s.summary->>'status' IN ('CANCELED','EXPIRED','EXPIRED_IN_MATCH')
      AND a.event_count BETWEEN 1 AND 20
      AND a.qty > 0 AND a.qty < r.quantity AND a.quote_qty > 0
      AND CASE WHEN jsonb_typeof(s.summary->'tradeIds') = 'array'
        THEN s.summary->'tradeIds'=a.ids
          AND jsonb_array_length(s.summary->'tradeIds')=a.event_count
        ELSE false END
      AND CASE
        WHEN s.summary->>'quantity' ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'
         AND s.summary->>'quoteQuantity' ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'
        THEN (s.summary->>'quantity')::numeric = a.qty
          AND (s.summary->>'quoteQuantity')::numeric = a.quote_qty
        ELSE false END
      AND s.summary->'fees'=a.fees
      AND NOT EXISTS (
        SELECT 1 FROM public.binance_bot_position_events bad
        WHERE bad.reservation_id=r.id AND (
          bad.account_id<>r.account_id OR bad.symbol<>r.symbol OR bad.side<>r.side
        )
      )
  );
$$;
REVOKE ALL ON FUNCTION public.binance_bot_verify_terminal_partial_ledger(uuid,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_verify_terminal_partial_ledger(uuid,text)
  TO service_role;
COMMIT;
