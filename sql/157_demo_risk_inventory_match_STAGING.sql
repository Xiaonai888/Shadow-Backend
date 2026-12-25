-- Owner-only comparison of independently attested inventory with current ledger.
BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_demo_inventory_match(p_account uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $$
 SELECT coalesce((SELECT a.inventory = coalesce((SELECT jsonb_agg(jsonb_build_object('symbol',p.symbol,'quantity',p.quantity,'costQuote',p.cost_quote) ORDER BY p.symbol) FROM public.binance_bot_positions p WHERE p.account_id=p_account AND p.quantity>0),'[]'::jsonb)
 AND a.observed_at BETWEEN clock_timestamp()-interval '15 seconds' AND clock_timestamp()
 AND NOT EXISTS(SELECT 1 FROM public.binance_bot_order_reservations WHERE state IN ('RESERVED','UNKNOWN'))
 FROM public.binance_bot_demo_inventory_attestations a WHERE a.account_id=p_account),false);
$$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_inventory_match(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
