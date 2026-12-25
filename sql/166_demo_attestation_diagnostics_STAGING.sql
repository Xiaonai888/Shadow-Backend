-- Owner-only diagnostics; never authorizes trading.
BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_demo_attestation_diagnostics(p_account uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH a AS (SELECT observed_at,inventory FROM public.binance_bot_demo_inventory_attestations WHERE account_id=p_account),
l AS (SELECT symbol,quantity,cost_quote FROM public.binance_bot_positions WHERE account_id=p_account AND (quantity<>0 OR cost_quote<>0) ORDER BY symbol LIMIT 11),
c AS (SELECT CASE WHEN p_account IS NULL THEN 'INVALID_SCOPE'
WHEN NOT EXISTS(SELECT 1 FROM public.binance_bot_active_account x JOIN public.binance_bot_accounts b ON b.id=x.account_id WHERE x.singleton=true AND b.id=p_account AND b.connected AND b.credentials IS NOT NULL) THEN 'ACCOUNT_NOT_ACTIVE'
WHEN EXISTS(SELECT 1 FROM public.binance_bot_order_reservations WHERE state IN ('RESERVED','UNKNOWN')) THEN 'PENDING_ORDER'
WHEN (SELECT count(*) FROM l)>10 THEN 'POSITION_LIMIT'
WHEN NOT EXISTS(SELECT 1 FROM a) THEN 'ATTESTATION_MISSING'
WHEN EXISTS(SELECT 1 FROM a WHERE observed_at NOT BETWEEN statement_timestamp()-interval '15 seconds' AND statement_timestamp()) THEN 'ATTESTATION_STALE'
WHEN EXISTS(SELECT 1 FROM l WHERE quantity<=0 OR cost_quote<0 OR symbol !~ '^[A-Z0-9]{2,16}USDT$') THEN 'INVALID_LEDGER'
WHEN (SELECT inventory FROM a) IS DISTINCT FROM (SELECT coalesce(jsonb_agg(jsonb_build_object('symbol',symbol,'quantity',quantity,'costQuote',cost_quote) ORDER BY symbol),'[]'::jsonb) FROM l) THEN 'LEDGER_CHANGED'
ELSE 'INVENTORY_MATCHED_ONLY' END AS status)
SELECT jsonb_build_object('accountId',p_account,'status',status,'complete',false,'executionAllowed',false) FROM c;
$$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_attestation_diagnostics(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
