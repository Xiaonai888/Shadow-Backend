-- Owner-only observational review; never an order permit.
BEGIN;
CREATE FUNCTION public.binance_bot_demo_portfolio_review(p_account uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH d AS (SELECT public.binance_bot_demo_attestation_diagnostics(p_account) AS v),
c AS (SELECT public.binance_bot_demo_quote_coverage(p_account) AS v),
l AS (SELECT max_order_quote,max_portfolio_quote FROM public.binance_bot_demo_portfolio_limits WHERE account_id=p_account),
p AS (SELECT p.symbol,p.quantity,p.cost_quote,q.upper_price FROM public.binance_bot_positions p LEFT JOIN public.binance_bot_demo_risk_quotes q USING(account_id,symbol) WHERE p.account_id=p_account AND (p.quantity<>0 OR p.cost_quote<>0) ORDER BY p.symbol LIMIT 11),
s AS (SELECT CASE WHEN p_account IS NULL THEN 'INVALID_SCOPE' WHEN (SELECT v->>'status' FROM d) IS DISTINCT FROM 'INVENTORY_MATCHED_ONLY' THEN 'INVENTORY_BLOCKED' WHEN NOT EXISTS(SELECT 1 FROM l) THEN 'LIMITS_MISSING' WHEN (SELECT v->>'overflow' FROM c) IS DISTINCT FROM 'false' OR EXISTS(SELECT 1 FROM c CROSS JOIN LATERAL jsonb_array_elements(v->'positions') x WHERE x->>'status' IS DISTINCT FROM 'OBSERVED_ONLY') OR EXISTS(SELECT 1 FROM p WHERE upper_price IS NULL) THEN 'QUOTES_BLOCKED' ELSE 'REVIEW_ONLY' END AS status),
t AS (SELECT coalesce(sum(greatest(ceil(cost_quote*1e16)/1e16::numeric,ceil(quantity*upper_price*1e16)/1e16::numeric)),0) AS exposure FROM p)
SELECT jsonb_build_object('accountId',p_account,'status',s.status,'complete',false,'executionAllowed',false) || CASE WHEN s.status='REVIEW_ONLY' THEN jsonb_build_object('exposureQuote',t.exposure::text,'maxPortfolioQuote',(SELECT max_portfolio_quote::text FROM l),'maxOrderQuote',(SELECT max_order_quote::text FROM l),'withinPortfolio',t.exposure<=(SELECT max_portfolio_quote FROM l)) ELSE '{}'::jsonb END FROM s CROSS JOIN t;
$$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_portfolio_review(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
