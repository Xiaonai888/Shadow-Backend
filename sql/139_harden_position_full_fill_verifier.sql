-- Shadow Binance Spot Demo: full-fill-only ledger verification.
-- Run AFTER sql/069, 071, 073, 074, 075, 079 and 118, in Supabase SQL Editor.
-- FULL_FILL_STRICT_V1: replacing the EXISTING verifier also hardens
-- the existing release trigger and both release RPCs. No new scheduler/trades.
BEGIN;
DO $$
BEGIN
  IF to_regprocedure('public.binance_bot_verify_position_order(uuid,text)') IS NULL
     OR to_regclass('public.binance_bot_fill_summaries') IS NULL
     OR to_regclass('public.binance_bot_position_events') IS NULL
     OR to_regclass('public.binance_bot_order_reservations') IS NULL
  THEN RAISE EXCEPTION 'POSITION_FULL_FILL_DEPENDENCIES_MISSING'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.binance_bot_verify_position_order(
  p_account uuid, p_reservation text
) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  -- FULL_FILL_STRICT_V1. This is an accounting verification, NEVER an execution permit.
  SELECT EXISTS (
    SELECT 1
    FROM public.binance_bot_order_reservations r
    JOIN public.binance_bot_fill_summaries s
      ON s.reservation_id = r.id AND s.account_id = r.account_id
    CROSS JOIN LATERAL (
      SELECT
        count(*)::bigint AS event_count,
        COALESCE(jsonb_agg(e.trade_id::text ORDER BY e.trade_id::text),'[]'::jsonb) AS ids,
        COALESCE(sum(e.quantity),0)::numeric AS qty,
        COALESCE(sum(e.quote_quantity),0)::numeric AS quote_qty,
        COALESCE((
          SELECT jsonb_object_agg(f.commission_asset,
            to_char(f.total,'FM999999999999999999999999999999999999990.000000000000000000'))
          FROM (
            SELECT x.commission_asset, sum(x.commission) AS total
            FROM public.binance_bot_position_events x
            WHERE x.reservation_id = r.id AND x.account_id = r.account_id
            GROUP BY x.commission_asset
          ) f
        ),'{}'::jsonb) AS fees
      FROM public.binance_bot_position_events e
      WHERE e.reservation_id = r.id AND e.account_id = r.account_id
        AND e.symbol = r.symbol AND e.side = r.side
    ) a
    WHERE p_account IS NOT NULL AND p_reservation IS NOT NULL
      AND r.id = p_reservation AND r.account_id = p_account
      AND r.state IN ('RESERVED','UNKNOWN','RECONCILED')
      AND r.side IN ('BUY','SELL')
      AND s.summary->>'status' = 'FILLED'
      AND a.event_count > 0 AND a.qty > 0 AND a.quote_qty > 0
      -- The original reserved quantity is the FULL executed exchange quantity;
      -- terminal partial fills must remain unresolved even when ledger matches.
      AND a.qty = r.quantity
      AND CASE WHEN jsonb_typeof(s.summary->'tradeIds') = 'array'
        THEN s.summary->'tradeIds' = a.ids
          AND jsonb_array_length(s.summary->'tradeIds') = a.event_count
        ELSE false END
      AND CASE
        WHEN s.summary->>'quantity' ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'
         AND s.summary->>'quoteQuantity' ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'
        THEN (s.summary->>'quantity')::numeric = a.qty
          AND (s.summary->>'quoteQuantity')::numeric = a.quote_qty
        ELSE false END
      AND s.summary->'fees' = a.fees
      -- Never ignore an extra event attached to this reservation under
      -- a different account, symbol or side.
      AND NOT EXISTS (
        SELECT 1 FROM public.binance_bot_position_events bad
        WHERE bad.reservation_id = r.id AND (
          bad.account_id <> r.account_id OR bad.symbol <> r.symbol OR bad.side <> r.side
        )
      )
  );
$$;
REVOKE ALL ON FUNCTION public.binance_bot_verify_position_order(uuid,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_verify_position_order(uuid,text)
  TO service_role;
COMMIT;
