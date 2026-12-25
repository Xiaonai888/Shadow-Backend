-- Staging only: trusted database owner, no runtime grant.
BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_demo_attestation_owner_write(p_account uuid,p_at_ms bigint,p_inventory jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE v_at timestamptz; v_inventory jsonb; v_current jsonb;
BEGIN
 IF p_account IS NULL OR p_at_ms IS NULL OR p_at_ms<0 OR p_at_ms>4102444800000 OR jsonb_typeof(p_inventory) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF jsonb_array_length(p_inventory)>10 THEN RETURN false; END IF;
 v_at:=to_timestamp(p_at_ms::double precision/1000);
 PERFORM pg_advisory_xact_lock(690063);
 PERFORM pg_advisory_xact_lock(730071);
 IF v_at NOT BETWEEN clock_timestamp()-interval '15 seconds' AND clock_timestamp() THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_active_account x JOIN public.binance_bot_accounts a ON a.id=x.account_id WHERE x.singleton=true AND a.id=p_account AND a.connected AND a.credentials IS NOT NULL) OR EXISTS(SELECT 1 FROM public.binance_bot_order_reservations WHERE state IN ('RESERVED','UNKNOWN')) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_inventory) e WHERE jsonb_typeof(e) IS DISTINCT FROM 'object' OR coalesce(e->>'symbol','') !~ '^[A-Z0-9]{2,16}USDT$' OR jsonb_typeof(e->'quantity') IS DISTINCT FROM 'string' OR jsonb_typeof(e->'costQuote') IS DISTINCT FROM 'string' OR coalesce(e->>'quantity','') !~ '^[0-9]{1,30}(\.[0-9]{1,18})?$' OR coalesce(e->>'costQuote','') !~ '^[0-9]{1,30}(\.[0-9]{1,18})?$') THEN RETURN false; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('symbol',e->>'symbol','quantity',(e->>'quantity')::numeric,'costQuote',(e->>'costQuote')::numeric) ORDER BY e->>'symbol'),'[]'::jsonb) INTO v_inventory FROM jsonb_array_elements(p_inventory) e;
 SELECT coalesce(jsonb_agg(jsonb_build_object('symbol',p.symbol,'quantity',p.quantity,'costQuote',p.cost_quote) ORDER BY p.symbol),'[]'::jsonb) INTO v_current FROM (SELECT symbol,quantity,cost_quote FROM public.binance_bot_positions WHERE account_id=p_account AND (quantity<>0 OR cost_quote<>0) ORDER BY symbol LIMIT 11) p;
 IF v_inventory IS DISTINCT FROM v_current OR EXISTS(SELECT 1 FROM jsonb_array_elements(v_inventory) e WHERE (e->>'quantity')::numeric<=0) THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_demo_inventory_attestations(account_id,observed_at,inventory) VALUES(p_account,v_at,v_inventory) ON CONFLICT(account_id) DO UPDATE SET observed_at=excluded.observed_at,inventory=excluded.inventory WHERE public.binance_bot_demo_inventory_attestations.observed_at<excluded.observed_at;
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_attestation_owner_write(uuid,bigint,jsonb) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
