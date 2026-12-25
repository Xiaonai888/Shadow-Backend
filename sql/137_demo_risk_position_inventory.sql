-- Read-only staging inventory. Does not certify exchange balances.
BEGIN;
CREATE FUNCTION public.binance_bot_demo_risk_inventory(p_account uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('accountId',a.id,'at',floor(extract(epoch FROM now())*1000)::bigint,
 'overflow',(SELECT count(*) FROM public.binance_bot_positions p WHERE p.account_id=a.id AND p.quantity>0)>20,
 'positions',coalesce((SELECT jsonb_agg(to_jsonb(v)) FROM (SELECT symbol,base_asset,quote_asset,quantity::text AS quantity,cost_quote::text AS cost_quote FROM public.binance_bot_positions WHERE account_id=a.id AND quantity>0 ORDER BY symbol LIMIT 21) v),'[]'::jsonb))
 FROM public.binance_bot_accounts a WHERE a.id=p_account AND a.connected;
$$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_risk_inventory(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_demo_risk_inventory(uuid) TO service_role;
COMMIT;
