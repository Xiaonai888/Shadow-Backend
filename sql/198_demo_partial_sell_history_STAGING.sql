-- No.08: tighten existing SELL receipt verification; no release activation.
BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_verify_settled_partial_sell(p_account uuid,p_reservation text)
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
 AND r.state='RECONCILED'
 AND f.summary->>'status' IN ('CANCELED','EXPIRED','EXPIRED_IN_MATCH')
 AND a.n BETWEEN 1 AND 20 AND a.qty>0 AND a.qty<r.quantity AND a.quote_qty>0
 AND x.remaining_quantity=r.quantity-a.qty-a.base_fee AND x.remaining_quantity>=0
 AND f.summary->'tradeIds'=a.ids
 AND CASE WHEN f.summary->>'quantity' ~ '^[0-9]{1,30}(\.[0-9]{1,18})?$' AND f.summary->>'quoteQuantity' ~ '^[0-9]{1,30}(\.[0-9]{1,18})?$'
 THEN (f.summary->>'quantity')::numeric=a.qty AND (f.summary->>'quoteQuantity')::numeric=a.quote_qty ELSE false END
 AND f.summary->'fees'=(SELECT jsonb_object_agg(z.asset,to_char(z.total,'FM999999999999999999999999999999999999990.000000000000000000')) FROM (SELECT e.commission_asset AS asset,sum(e.commission) AS total FROM public.binance_bot_position_events e WHERE e.reservation_id=r.id GROUP BY e.commission_asset) z)
 AND NOT EXISTS (SELECT 1 FROM public.binance_bot_position_events e WHERE e.reservation_id=r.id AND (e.account_id<>r.account_id OR e.symbol<>r.symbol OR e.side<>'SELL' OR e.commission_asset NOT IN (left(r.symbol,length(r.symbol)-4),'USDT')))
 AND EXISTS (SELECT 1 FROM public.binance_bot_protective_exit_history h WHERE h.exit_reservation_id=r.id AND h.account_id=r.account_id AND h.claim_snapshot=x.claim_snapshot AND h.remaining_quantity=x.remaining_quantity AND h.entry_reservation_id=x.claim_snapshot->>'entry_reservation_id')
 AND x.claim_snapshot->>'exit_reservation_id'=r.id AND x.claim_snapshot->>'account_id'=r.account_id::text AND x.claim_snapshot->>'symbol'=r.symbol
 );
$$;
REVOKE ALL ON FUNCTION public.binance_bot_verify_settled_partial_sell(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_verify_settled_partial_sell(uuid,text) TO service_role;
COMMIT;
