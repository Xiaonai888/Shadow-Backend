BEGIN;
CREATE FUNCTION public.binance_bot_demo_quote_coverage(p_account uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH p AS (SELECT symbol,quantity,cost_quote,quote_asset FROM public.binance_bot_positions WHERE account_id=p_account AND (quantity<>0 OR cost_quote<>0) ORDER BY symbol LIMIT 11),
v AS (SELECT p.symbol,CASE WHEN p.quantity<=0 OR p.cost_quote<0 OR p.quote_asset<>'USDT' THEN 'INVALID_POSITION' WHEN q.symbol IS NULL THEN 'MISSING' WHEN q.observed_at NOT BETWEEN statement_timestamp()-interval '15 seconds' AND statement_timestamp() THEN 'STALE' ELSE 'OBSERVED_ONLY' END AS status FROM p LEFT JOIN public.binance_bot_demo_risk_quotes q ON q.account_id=p_account AND q.symbol=p.symbol)
SELECT jsonb_build_object('accountId',p_account,'positions',coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY symbol) FROM v),'[]'::jsonb),'overflow',(SELECT count(*) FROM p)>10,'complete',false,'executionAllowed',false);
$$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_quote_coverage(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
