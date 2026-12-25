BEGIN;
CREATE FUNCTION public.binance_bot_demo_portfolio_evidence(p_account uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('accountId',a.id,'mode','SPOT_DEMO','at',floor(extract(epoch FROM now())*1000)::bigint,
 'complete',false AND NOT EXISTS(SELECT 1 FROM public.binance_bot_positions p LEFT JOIN public.binance_bot_demo_risk_quotes q USING(account_id,symbol) WHERE p.account_id=a.id AND p.quantity>0 AND (p.quote_asset<>'USDT' OR p.symbol<>p.base_asset||p.quote_asset OR q.upper_price IS NULL OR q.observed_at>now() OR q.observed_at<now()-interval '15 seconds'))
 AND NOT EXISTS(SELECT 1 FROM public.binance_bot_order_reservations r WHERE r.state IN ('RESERVED','UNKNOWN'))
 AND (SELECT count(*) FROM public.binance_bot_positions p WHERE p.account_id=a.id AND p.quantity>0)<=100,
 'positions',coalesce((SELECT jsonb_agg(jsonb_build_object('symbol',p.symbol,'costQuote',ceil(p.cost_quote*1e16)/1e16::numeric,'valuationQuote',ceil(p.quantity*q.upper_price*1e16)/1e16::numeric,'verified',false)) FROM public.binance_bot_positions p LEFT JOIN public.binance_bot_demo_risk_quotes q USING(account_id,symbol) WHERE p.account_id=a.id AND p.quantity>0),'[]'::jsonb), 'pendingBuys','[]'::jsonb)
 FROM public.binance_bot_accounts a WHERE a.id=p_account AND a.connected;
$$;
-- Staging evidence intentionally cannot certify nonempty positions yet.
REVOKE ALL ON FUNCTION public.binance_bot_demo_portfolio_evidence(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_demo_portfolio_evidence(uuid) TO service_role;
COMMIT;
