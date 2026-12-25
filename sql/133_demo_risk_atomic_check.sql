-- Staging transaction gate; existing reservation path remains unchanged.
BEGIN;
CREATE FUNCTION public.binance_bot_demo_atomic_risk_check(p_account uuid,p_symbol text,p_quantity numeric)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE lim record; q numeric; total numeric; evidence jsonb;
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 IF p_account IS NULL OR p_symbol IS NULL OR p_symbol !~ '^[A-Z0-9]{2,16}USDT$' OR p_quantity IS NULL OR NOT (p_quantity>0 AND p_quantity<1e16) THEN RETURN false; END IF;
 SELECT * INTO lim FROM public.binance_bot_demo_portfolio_limits WHERE account_id=p_account;
 IF NOT FOUND THEN RETURN false; END IF;
 evidence:=public.binance_bot_demo_portfolio_evidence(p_account);
 IF (evidence->>'complete')::boolean IS DISTINCT FROM true THEN RETURN false; END IF;
 SELECT upper_price INTO q FROM public.binance_bot_demo_risk_quotes WHERE account_id=p_account AND symbol=p_symbol AND observed_at BETWEEN clock_timestamp()-interval '15 seconds' AND clock_timestamp();
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT coalesce(sum(greatest((x->>'costQuote')::numeric,(x->>'valuationQuote')::numeric)),0) INTO total FROM jsonb_array_elements(evidence->'positions') x;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(evidence->'positions') x WHERE (x->>'verified')::boolean IS DISTINCT FROM true OR x->>'costQuote' IS NULL OR x->>'valuationQuote' IS NULL) THEN RETURN false; END IF;
 RETURN coalesce(q*p_quantity<=lim.max_order_quote AND total+q*p_quantity<=lim.max_portfolio_quote,false);
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_atomic_risk_check(uuid,text,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_demo_atomic_risk_check(uuid,text,numeric) TO service_role;
COMMIT;
