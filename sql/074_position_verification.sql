BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_verify_position_order(p_account uuid,p_reservation text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT COALESCE((SELECT
 jsonb_typeof(s.summary->'tradeIds')='array'
 AND s.summary->'tradeIds' = a.ids
 AND (s.summary->>'quantity')::numeric=a.qty
 AND (s.summary->>'quoteQuantity')::numeric=a.quote_qty
 AND s.summary->'fees'=a.fees
 FROM public.binance_bot_fill_summaries s
 JOIN public.binance_bot_order_reservations r ON r.id=s.reservation_id AND r.account_id=s.account_id
 CROSS JOIN LATERAL (
 SELECT COALESCE(jsonb_agg(e.trade_id::text ORDER BY e.trade_id::text),'[]'::jsonb) ids,
 COALESCE(sum(e.quantity),0) qty,COALESCE(sum(e.quote_quantity),0) quote_qty,
 COALESCE((SELECT jsonb_object_agg(f.commission_asset,to_char(f.total,'FM999999999999999999999999999999999999990.000000000000000000')) FROM (
 SELECT commission_asset,sum(commission) total FROM public.binance_bot_position_events WHERE reservation_id=r.id AND account_id=r.account_id GROUP BY commission_asset) f),'{}'::jsonb) fees
 FROM public.binance_bot_position_events e WHERE e.reservation_id=r.id AND e.account_id=r.account_id AND e.symbol=r.symbol AND e.side=r.side
 ) a WHERE r.id=p_reservation AND r.account_id=p_account
 AND s.summary->>'status' IN ('FILLED','CANCELED','EXPIRED','EXPIRED_IN_MATCH','REJECTED')),false);
$$;
REVOKE ALL ON FUNCTION public.binance_bot_verify_position_order(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_verify_position_order(uuid,text) TO service_role;
COMMIT;
