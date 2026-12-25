BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_demo_attestation_owner_clear(p_account uuid,p_at_ms bigint)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF p_account IS NULL OR p_at_ms IS NULL OR p_at_ms<0 OR p_at_ms>4102444800000 THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(690063);
 PERFORM pg_advisory_xact_lock(730071);
 DELETE FROM public.binance_bot_demo_inventory_attestations WHERE account_id=p_account AND observed_at<=to_timestamp(p_at_ms::double precision/1000);
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_attestation_owner_clear(uuid,bigint) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
