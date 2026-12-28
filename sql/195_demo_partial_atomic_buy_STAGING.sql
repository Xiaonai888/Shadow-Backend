-- Shadow Binance No.08: protected partial BUY settlement (STAGING / CLOSED).
-- Review only, not deploy permission. Execute only AFTER SQL 101, 114, 139, 194.
-- Never renames the existing verifier: in-place CREATE OR REPLACE retains its OID,
-- including the existing SQL 079 release-trigger dependency.
-- Service-role EXECUTE on settlement stays REVOKED; no automatic orders.
BEGIN;
DO $$
BEGIN
 IF to_regprocedure('public.binance_bot_verify_position_order(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_verify_terminal_partial_ledger(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_release_verified_order(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_arm_protective_revision(uuid,text)') IS NULL
 OR to_regclass('public.binance_bot_protective_state') IS NULL
 OR to_regclass('public.binance_bot_protective_drafts') IS NULL
 OR to_regclass('public.binance_bot_position_events') IS NULL
 THEN RAISE EXCEPTION 'STAGE_195_DEPENDENCIES_MISSING'; END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.binance_bot_partial_buy_settlements (
 reservation_id text PRIMARY KEY REFERENCES public.binance_bot_order_reservations(id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 symbol text NOT NULL CHECK (symbol ~ '^[A-Z0-9]{2,16}USDT$'),
 summary jsonb NOT NULL CHECK (jsonb_typeof(summary)='object'),
 net_base_quantity numeric(48,18) NOT NULL CHECK (net_base_quantity>0),
 last_trade_id numeric(20,0) NOT NULL,
 last_executed_at timestamptz NOT NULL,
 settled_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.binance_bot_partial_buy_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_partial_buy_settlements FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.binance_bot_partial_buy_settlements TO service_role;

-- Preserve the SQL 139 full-fill-only predicate in its own helper, verbatim.
-- This helper does not change SQL 139 and is not an execution permit.
CREATE OR REPLACE FUNCTION public.binance_bot_verify_full_position_order(
 p_account uuid,p_reservation text
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT EXISTS (
  SELECT 1 FROM public.binance_bot_order_reservations r
  JOIN public.binance_bot_fill_summaries s
   ON s.reservation_id=r.id AND s.account_id=r.account_id
  CROSS JOIN LATERAL (
   SELECT count(*)::bigint AS event_count,
    COALESCE(jsonb_agg(e.trade_id::text ORDER BY e.trade_id::text),'[]'::jsonb) AS ids,
    COALESCE(sum(e.quantity),0)::numeric AS qty,
    COALESCE(sum(e.quote_quantity),0)::numeric AS quote_qty,
    COALESCE((SELECT jsonb_object_agg(f.commission_asset,
     to_char(f.total,'FM999999999999999999999999999999999999990.000000000000000000'))
     FROM (SELECT x.commission_asset,sum(x.commission) AS total
      FROM public.binance_bot_position_events x
      WHERE x.reservation_id=r.id AND x.account_id=r.account_id
      GROUP BY x.commission_asset) f),'{}'::jsonb) AS fees
   FROM public.binance_bot_position_events e
   WHERE e.reservation_id=r.id AND e.account_id=r.account_id
    AND e.symbol=r.symbol AND e.side=r.side
  ) a
  WHERE p_account IS NOT NULL AND p_reservation IS NOT NULL
   AND r.id=p_reservation AND r.account_id=p_account
   AND r.state IN ('RESERVED','UNKNOWN','RECONCILED')
   AND r.side IN ('BUY','SELL')
   AND s.summary->>'status'='FILLED'
   AND a.event_count>0 AND a.qty>0 AND a.quote_qty>0
   AND a.qty=r.quantity
   AND CASE WHEN jsonb_typeof(s.summary->'tradeIds')='array'
    THEN s.summary->'tradeIds'=a.ids
     AND jsonb_array_length(s.summary->'tradeIds')=a.event_count
    ELSE false END
   AND CASE
    WHEN s.summary->>'quantity' ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'
     AND s.summary->>'quoteQuantity' ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'
    THEN (s.summary->>'quantity')::numeric=a.qty
     AND (s.summary->>'quoteQuantity')::numeric=a.quote_qty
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
REVOKE ALL ON FUNCTION public.binance_bot_verify_full_position_order(uuid,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_verify_full_position_order(uuid,text) TO service_role;

-- Durable historic receipt must match every recorded terminal partial trade.
-- This is NOT a substitute for SQL 194's unresolved-state preflight.
CREATE OR REPLACE FUNCTION public.binance_bot_verify_settled_partial_buy(
 p_account uuid,p_reservation text
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT EXISTS (
  SELECT 1 FROM public.binance_bot_order_reservations r
  JOIN public.binance_bot_partial_buy_settlements x
   ON x.reservation_id=r.id AND x.account_id=r.account_id AND x.symbol=r.symbol
  JOIN public.binance_bot_fill_summaries s
   ON s.reservation_id=r.id AND s.account_id=r.account_id AND s.summary=x.summary
  JOIN public.binance_bot_protective_state ps
   ON ps.reservation_id=r.id AND ps.account_id=r.account_id AND ps.symbol=r.symbol
  CROSS JOIN LATERAL (
   SELECT count(*)::bigint AS event_count,
    COALESCE(jsonb_agg(e.trade_id::text ORDER BY e.trade_id::text),'[]'::jsonb) AS ids,
    COALESCE(sum(e.quantity),0)::numeric AS qty,
    COALESCE(sum(e.quote_quantity),0)::numeric AS quote_qty,
    COALESCE(sum(CASE WHEN e.commission_asset=left(r.symbol,length(r.symbol)-4)
     THEN e.commission ELSE 0 END),0)::numeric AS base_fee,
    COALESCE((SELECT jsonb_object_agg(f.commission_asset,
     to_char(f.total,'FM999999999999999999999999999999999999990.000000000000000000'))
     FROM (SELECT z.commission_asset,sum(z.commission) AS total
       FROM public.binance_bot_position_events z
       WHERE z.reservation_id=r.id AND z.account_id=r.account_id
       GROUP BY z.commission_asset) f),'{}'::jsonb) AS fees
   FROM public.binance_bot_position_events e
   WHERE e.reservation_id=r.id AND e.account_id=r.account_id
    AND e.symbol=r.symbol AND e.side='BUY'
  ) a
  CROSS JOIN LATERAL (
   SELECT e.trade_id,e.executed_at FROM public.binance_bot_position_events e
   WHERE e.reservation_id=r.id AND e.account_id=r.account_id
    AND e.symbol=r.symbol AND e.side='BUY'
   ORDER BY e.executed_at DESC,e.trade_id DESC LIMIT 1
  ) newest
  WHERE p_account IS NOT NULL AND p_reservation ~ '^shd_[0-9a-f]{32}$'
   AND r.id=p_reservation AND r.account_id=p_account
   AND r.state IN ('RESERVED','UNKNOWN','RECONCILED')
   AND r.side='BUY' AND r.symbol ~ '^[A-Z0-9]{2,16}USDT$'
   AND s.summary->>'status' IN ('CANCELED','EXPIRED','EXPIRED_IN_MATCH')
   AND a.event_count BETWEEN 1 AND 20 AND a.qty>0 AND a.qty<r.quantity
   AND a.quote_qty>0 AND a.base_fee<a.qty
   AND x.net_base_quantity=a.qty-a.base_fee
   AND x.last_trade_id=newest.trade_id
   AND x.last_executed_at=newest.executed_at
   AND CASE WHEN jsonb_typeof(s.summary->'tradeIds')='array'
    THEN s.summary->'tradeIds'=a.ids
     AND jsonb_array_length(s.summary->'tradeIds')=a.event_count
    ELSE false END
   AND CASE
    WHEN s.summary->>'quantity' ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'
     AND s.summary->>'quoteQuantity' ~ '^(0|[1-9][0-9]{0,29})(\.[0-9]{1,18})?$'
    THEN (s.summary->>'quantity')::numeric=a.qty
     AND (s.summary->>'quoteQuantity')::numeric=a.quote_qty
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
REVOKE ALL ON FUNCTION public.binance_bot_verify_settled_partial_buy(uuid,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_verify_settled_partial_buy(uuid,text) TO service_role;

-- Crucially: replace SAME FUNCTION SIGNATURE, without RENAME. Existing trigger
-- and release RPC continue to use exactly the same PostgreSQL function OID.
CREATE OR REPLACE FUNCTION public.binance_bot_verify_position_order(
 p_account uuid,p_reservation text
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT public.binance_bot_verify_full_position_order(p_account,p_reservation) IS TRUE
   OR public.binance_bot_verify_settled_partial_buy(p_account,p_reservation) IS TRUE;
$$;
REVOKE ALL ON FUNCTION public.binance_bot_verify_position_order(uuid,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_verify_position_order(uuid,text) TO service_role;

-- Intentionally NOT granted to service_role. Requires separate reviewed
-- activation after genuine PostgreSQL transaction/rollback tests.
CREATE OR REPLACE FUNCTION public.binance_bot_settle_partial_buy(
 p_account uuid,p_reservation text
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE r record; d record; p record; f record;
 n numeric; last_id numeric; last_at timestamptz;
BEGIN
 IF p_account IS NULL OR p_reservation IS NULL OR
  p_reservation !~ '^shd_[0-9a-f]{32}$' THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 SELECT * INTO r FROM public.binance_bot_order_reservations
 WHERE id=p_reservation AND account_id=p_account AND side='BUY' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF r.state='RECONCILED' THEN
  RETURN public.binance_bot_verify_settled_partial_buy(p_account,p_reservation);
 END IF;
 IF r.state NOT IN ('RESERVED','UNKNOWN') OR
  public.binance_bot_verify_terminal_partial_ledger(p_account,p_reservation) IS DISTINCT FROM true
 THEN RETURN false; END IF;
 SELECT * INTO d FROM public.binance_bot_protective_drafts
 WHERE reservation_id=r.id AND account_id=p_account AND symbol=r.symbol;
 IF NOT FOUND OR d.entry_price<=0 OR d.stop_price<=0 OR
  d.stop_price>=d.entry_price OR d.target_price<=d.entry_price THEN RETURN false; END IF;
 SELECT * INTO p FROM public.binance_bot_positions
 WHERE account_id=p_account AND symbol=r.symbol FOR UPDATE;
 IF NOT FOUND OR p.quote_asset<>'USDT' OR p.base_asset||p.quote_asset<>r.symbol
 THEN RETURN false; END IF;
 SELECT * INTO f FROM public.binance_bot_fill_summaries
 WHERE reservation_id=r.id AND account_id=p_account;
 IF NOT FOUND THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.binance_bot_position_events
  WHERE reservation_id=r.id AND commission_asset NOT IN (p.base_asset,p.quote_asset))
 THEN RETURN false; END IF;
 SELECT sum(quantity-CASE WHEN commission_asset=p.base_asset THEN commission ELSE 0 END)
 INTO n FROM public.binance_bot_position_events
 WHERE reservation_id=r.id AND account_id=p_account AND symbol=r.symbol AND side='BUY';
 SELECT trade_id,executed_at INTO last_id,last_at
 FROM public.binance_bot_position_events
 WHERE reservation_id=r.id AND account_id=p_account AND symbol=r.symbol AND side='BUY'
 ORDER BY executed_at DESC,trade_id DESC LIMIT 1;
 IF n IS NULL OR n<=0 OR p.quantity<>n OR
  p.last_trade_id IS DISTINCT FROM last_id OR p.last_executed_at IS DISTINCT FROM last_at
 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public.binance_bot_protective_state
  WHERE account_id=p_account AND symbol=r.symbol)
 OR EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_claims
  WHERE account_id=p_account AND symbol=r.symbol)
 THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_protective_state
  (reservation_id,account_id,symbol,quantity,last_trade_id,last_executed_at)
 VALUES(r.id,p_account,r.symbol,n,last_id,last_at);
 INSERT INTO public.binance_bot_partial_buy_settlements
  (reservation_id,account_id,symbol,summary,net_base_quantity,last_trade_id,last_executed_at)
 VALUES(r.id,p_account,r.symbol,f.summary,n,last_id,last_at);
 IF public.binance_bot_release_verified_order(p_account,r.id) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'PARTIAL_RELEASE_FAILED'; END IF;
 IF public.binance_bot_arm_protective_revision(p_account,r.id) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'PARTIAL_ARM_FAILED'; END IF;
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_settle_partial_buy(uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
