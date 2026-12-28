-- Staging only. Keep both settlement functions inaccessible to service_role.
BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_verify_position_order(p_account uuid,p_reservation text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT public.binance_bot_verify_full_position_order(p_account,p_reservation) IS TRUE
 OR public.binance_bot_verify_settled_partial_buy(p_account,p_reservation) IS TRUE
 OR public.binance_bot_verify_settled_partial_sell(p_account,p_reservation) IS TRUE;
$$;
CREATE OR REPLACE FUNCTION public.binance_bot_settle_terminal_partial(p_account uuid,p_reservation text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r record;
BEGIN
 IF p_account IS NULL OR p_reservation IS NULL OR p_reservation !~ '^shd_[0-9a-f]{32}$' THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 SELECT * INTO r FROM public.binance_bot_order_reservations WHERE id=p_reservation AND account_id=p_account FOR UPDATE;
 IF NOT FOUND OR r.state NOT IN ('RESERVED','UNKNOWN') THEN RETURN false; END IF;
 IF public.binance_bot_verify_terminal_partial_ledger(p_account,p_reservation) IS DISTINCT FROM true THEN RETURN false; END IF;
 IF r.side='BUY' THEN RETURN public.binance_bot_settle_partial_buy(p_account,p_reservation);
 ELSIF r.side='SELL' THEN RETURN public.binance_bot_settle_partial_sell(p_account,p_reservation);
 END IF;
 RETURN false;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_settle_terminal_partial(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
ROLLBACK; -- Review only until historical SELL evidence is hardened.
