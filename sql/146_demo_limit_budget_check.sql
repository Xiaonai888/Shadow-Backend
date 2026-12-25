BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_demo_limit_budget_check(p_account uuid,p_quantity numeric,p_price numeric,p_reserved numeric)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE lim record; e jsonb; exposure numeric;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 IF NOT coalesce(p_quantity>0 AND p_quantity<1e16 AND p_price>0 AND p_price<1e16 AND p_reserved>=p_quantity*p_price AND p_reserved<1e16,false) THEN RETURN false; END IF;
 SELECT * INTO lim FROM public.binance_bot_demo_portfolio_limits WHERE account_id=p_account;
 IF NOT FOUND THEN RETURN false; END IF;
 e:=public.binance_bot_demo_portfolio_evidence(p_account);
 IF e->>'complete' IS DISTINCT FROM 'true' OR e->>'accountId' IS DISTINCT FROM p_account::text OR e->>'mode' IS DISTINCT FROM 'SPOT_DEMO' OR jsonb_typeof(e->'positions') IS DISTINCT FROM 'array' OR e->'pendingBuys' IS DISTINCT FROM '[]'::jsonb THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(e->'positions') x WHERE x->>'verified' IS DISTINCT FROM 'true' OR NOT coalesce((x->>'costQuote')::numeric>=0 AND (x->>'valuationQuote')::numeric>=0,false)) THEN RETURN false; END IF;
 SELECT coalesce(sum(greatest((x->>'costQuote')::numeric,(x->>'valuationQuote')::numeric)),0) INTO exposure FROM jsonb_array_elements(e->'positions') x;
 RETURN coalesce(p_reserved<=lim.max_order_quote AND exposure+p_reserved<=lim.max_portfolio_quote,false);
EXCEPTION WHEN OTHERS THEN RETURN false;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_limit_budget_check(uuid,numeric,numeric,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_demo_limit_budget_check(uuid,numeric,numeric,numeric) TO service_role;
COMMIT;
