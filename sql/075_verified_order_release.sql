BEGIN;
-- Explicit recovery only; never submit an exchange order.
CREATE OR REPLACE FUNCTION public.binance_bot_release_verified_order(p_account uuid,p_reservation text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_state text;
BEGIN
 IF p_account IS NULL OR p_reservation IS NULL OR p_reservation !~ '^shd_[0-9a-f]{32}$' THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 SELECT state INTO v_state FROM public.binance_bot_order_reservations WHERE id=p_reservation AND account_id=p_account FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF public.binance_bot_verify_position_order(p_account,p_reservation) IS DISTINCT FROM true THEN RETURN false; END IF;
 IF v_state='RECONCILED' THEN RETURN true; END IF;
 UPDATE public.binance_bot_order_reservations SET state='RECONCILED' WHERE id=p_reservation AND account_id=p_account AND state IN ('RESERVED','UNKNOWN');
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_release_verified_order(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_release_verified_order(uuid,text) TO service_role;
COMMIT;
