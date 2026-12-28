-- Staging only. Requires 194-198. No permission activation.
BEGIN;
DO $$
BEGIN
 IF to_regprocedure('public.binance_bot_verify_full_position_order(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_verify_settled_partial_buy(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_verify_settled_partial_sell(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_verify_terminal_partial_ledger(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_settle_partial_buy(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_settle_partial_sell(uuid,text)') IS NULL
 OR to_regprocedure('public.binance_bot_verify_position_order(uuid,text)') IS NULL
 THEN RAISE EXCEPTION 'STAGE_197_DEPENDENCIES_MISSING'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.binance_bot_verify_pending_partial_sell_receipt(p_account uuid,p_reservation text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT EXISTS (
 SELECT 1 FROM public.binance_bot_partial_sell_settlements x
 JOIN public.binance_bot_order_reservations r ON r.id=x.reservation_id AND r.account_id=x.account_id
 JOIN public.binance_bot_fill_summaries f ON f.reservation_id=r.id AND f.account_id=r.account_id AND f.summary=x.summary
 CROSS JOIN LATERAL (
 SELECT count(*) AS n, sum(e.quantity) AS qty, sum(e.quote_quantity) AS quote_qty,
 sum(CASE WHEN e.commission_asset=left(r.symbol,length(r.symbol)-4) THEN e.commission ELSE 0 END) AS base_fee,
 jsonb_agg(e.trade_id::text ORDER BY e.trade_id::text) AS ids
 FROM public.binance_bot_position_events e WHERE e.reservation_id=r.id AND e.account_id=r.account_id AND e.symbol=r.symbol AND e.side='SELL'
 ) a
 WHERE r.id=p_reservation AND r.account_id=p_account AND r.side='SELL'
 AND r.symbol ~ '^[A-Z0-9]{2,16}USDT$'
 AND r.state IN ('RESERVED','UNKNOWN','RECONCILED')
 AND f.summary->>'status' IN ('CANCELED','EXPIRED','EXPIRED_IN_MATCH')
 AND a.n BETWEEN 1 AND 20 AND a.qty>0 AND a.qty<r.quantity AND a.quote_qty>0
 AND x.remaining_quantity=r.quantity-a.qty-a.base_fee AND x.remaining_quantity>=0
 AND f.summary->'tradeIds'=a.ids
 AND CASE WHEN f.summary->>'quantity' ~ '^[0-9]{1,30}(\.[0-9]{1,18})?$' AND f.summary->>'quoteQuantity' ~ '^[0-9]{1,30}(\.[0-9]{1,18})?$'
 THEN (f.summary->>'quantity')::numeric=a.qty AND (f.summary->>'quoteQuantity')::numeric=a.quote_qty ELSE false END
 AND f.summary->'fees'=(SELECT jsonb_object_agg(z.asset,to_char(z.total,'FM999999999999999999999999999999999999990.000000000000000000')) FROM (SELECT e.commission_asset AS asset,sum(e.commission) AS total FROM public.binance_bot_position_events e WHERE e.reservation_id=r.id GROUP BY e.commission_asset) z)
 AND NOT EXISTS (SELECT 1 FROM public.binance_bot_position_events e WHERE e.reservation_id=r.id AND (e.account_id<>r.account_id OR e.symbol<>r.symbol OR e.side<>'SELL' OR e.commission_asset NOT IN (left(r.symbol,length(r.symbol)-4),'USDT')))
 AND EXISTS (SELECT 1 FROM public.binance_bot_protective_exit_claims c
 JOIN public.binance_bot_protective_state ps ON ps.reservation_id=c.entry_reservation_id AND ps.account_id=c.account_id AND ps.symbol=c.symbol
 JOIN public.binance_bot_positions p ON p.account_id=c.account_id AND p.symbol=c.symbol
 WHERE c.exit_reservation_id=r.id AND c.account_id=r.account_id AND c.symbol=r.symbol
 AND c.quantity=r.quantity AND to_jsonb(c)=x.claim_snapshot
 AND ps.quantity=c.quantity AND ps.last_trade_id=c.bound_last_trade_id AND ps.last_executed_at=c.bound_last_executed_at
 AND p.quantity=x.remaining_quantity AND p.base_asset||p.quote_asset=r.symbol AND p.quote_asset='USDT'
 AND EXISTS (SELECT 1 FROM public.binance_bot_position_events e WHERE e.reservation_id=r.id AND e.account_id=r.account_id AND e.symbol=r.symbol AND e.side='SELL' AND e.trade_id=p.last_trade_id AND e.executed_at=p.last_executed_at AND (e.executed_at,e.trade_id)>(c.bound_last_executed_at,c.bound_last_trade_id)
 AND NOT EXISTS (SELECT 1 FROM public.binance_bot_position_events newer WHERE newer.reservation_id=r.id AND (newer.executed_at,newer.trade_id)>(e.executed_at,e.trade_id))))
 AND x.claim_snapshot->>'exit_reservation_id'=r.id AND x.claim_snapshot->>'account_id'=r.account_id::text AND x.claim_snapshot->>'symbol'=r.symbol
 );
$$;
REVOKE ALL ON FUNCTION public.binance_bot_verify_pending_partial_sell_receipt(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_verify_pending_partial_sell_receipt(uuid,text) TO service_role;
-- Keep original verifier OID.

-- Receipt and live claim required before finalization; historical proof required afterward.
CREATE OR REPLACE FUNCTION public.binance_bot_verify_position_order(
 p_account uuid,p_reservation text
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT public.binance_bot_verify_full_position_order(p_account,p_reservation) IS TRUE
 OR public.binance_bot_verify_settled_partial_buy(p_account,p_reservation) IS TRUE
 OR public.binance_bot_verify_pending_partial_sell_receipt(p_account,p_reservation) IS TRUE
 OR public.binance_bot_verify_settled_partial_sell(p_account,p_reservation) IS TRUE;
$$;
REVOKE ALL ON FUNCTION public.binance_bot_verify_position_order(uuid,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_verify_position_order(uuid,text) TO service_role;

-- One existing-transaction dispatcher. Permission stays revoked from service_role.
-- No fallback from BUY to SELL and no automatic retry of ambiguous outcomes.
CREATE OR REPLACE FUNCTION public.binance_bot_settle_terminal_partial(
 p_account uuid,p_reservation text
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE r record;
BEGIN
 IF p_account IS NULL OR p_reservation IS NULL
  OR p_reservation !~ '^shd_[0-9a-f]{32}$' THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 SELECT id,account_id,side,state INTO r
 FROM public.binance_bot_order_reservations
 WHERE id=p_reservation AND account_id=p_account AND state IN ('RESERVED','UNKNOWN')
 FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF public.binance_bot_verify_terminal_partial_ledger(p_account,p_reservation)
  IS DISTINCT FROM true THEN RETURN false; END IF;
 -- SQL 195 performs a second ledger check and atomic bind/release/arm.
 IF r.side='BUY' THEN
  RETURN public.binance_bot_settle_partial_buy(p_account,p_reservation);
 END IF;
 IF r.side='SELL' THEN
  IF public.binance_bot_settle_partial_sell(p_account,p_reservation) IS DISTINCT FROM true THEN RETURN false; END IF;
  IF public.binance_bot_verify_settled_partial_sell(p_account,p_reservation) IS DISTINCT FROM true THEN RAISE EXCEPTION 'PARTIAL_SELL_HISTORY_FAILED'; END IF;
  RETURN true;
 END IF;
 RETURN false;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_settle_terminal_partial(uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
