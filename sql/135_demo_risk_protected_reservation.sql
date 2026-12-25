-- STAGING ONLY. Existing callers unchanged. Evidence remains fail-closed.
BEGIN;
CREATE FUNCTION public.binance_bot_reserve_demo_risk_protected(p_account uuid,p_id text,p_symbol text,p_quantity numeric,p_entry numeric,p_stop numeric,p_target numeric)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 IF public.binance_bot_demo_atomic_risk_check(p_account,p_symbol,p_quantity) IS DISTINCT FROM true THEN RETURN false; END IF;
 RETURN public.binance_bot_reserve_demo_protected(p_account,p_id,p_symbol,p_quantity,p_entry,p_stop,p_target);
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_reserve_demo_risk_protected(uuid,text,text,numeric,numeric,numeric,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_reserve_demo_risk_protected(uuid,text,text,numeric,numeric,numeric,numeric) TO service_role;
COMMIT;
