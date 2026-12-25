-- Owner-only staging observation; not a guaranteed execution price.
BEGIN;
CREATE FUNCTION public.binance_bot_demo_quote_owner_write(p_account uuid,p_symbol text,p_price numeric,p_at_ms bigint)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
DECLARE t timestamptz;
BEGIN
 IF p_account IS NULL OR p_symbol IS NULL OR p_symbol !~ '^[A-Z0-9]{2,16}USDT$' OR p_price IS NULL OR NOT (p_price>0 AND p_price<1e16) OR scale(p_price)>18 OR p_at_ms IS NULL OR p_at_ms<0 OR p_at_ms>4102444800000 THEN RETURN false; END IF;
 t:=to_timestamp(p_at_ms::double precision/1000);
 PERFORM pg_advisory_xact_lock(690063);
 PERFORM pg_advisory_xact_lock(730071);
 IF t NOT BETWEEN clock_timestamp()-interval '15 seconds' AND clock_timestamp() THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_active_account x JOIN public.binance_bot_accounts a ON a.id=x.account_id WHERE x.singleton=true AND a.id=p_account AND a.connected AND a.credentials IS NOT NULL) OR EXISTS(SELECT 1 FROM public.binance_bot_order_reservations WHERE state IN ('RESERVED','UNKNOWN')) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_positions WHERE account_id=p_account AND symbol=p_symbol AND quantity>0 AND quote_asset='USDT') THEN RETURN false; END IF;
 INSERT INTO public.binance_bot_demo_risk_quotes(account_id,symbol,upper_price,observed_at) VALUES(p_account,p_symbol,p_price,t) ON CONFLICT(account_id,symbol) DO UPDATE SET upper_price=excluded.upper_price,observed_at=excluded.observed_at WHERE public.binance_bot_demo_risk_quotes.observed_at<excluded.observed_at;
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_quote_owner_write(uuid,text,numeric,bigint) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
