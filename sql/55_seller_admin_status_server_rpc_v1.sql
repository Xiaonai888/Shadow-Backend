-- Server-only moderation adapter for the existing SQL 24 atomic status writer.
-- Apply in staging first; does not activate any feature flag or mutate stores.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_admin_status_server_v1(
 p_store uuid,p_actor uuid,p_expected text,p_target text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_status text;
BEGIN
 -- Backend has already verified the live owner session, device, PIN and safe mode.
 -- Recheck the account under lock; never trust an actor supplied by the browser.
 IF p_actor IS NULL OR p_store IS NULL THEN RAISE EXCEPTION 'SELLER_ADMIN_INVALID_ACTION'; END IF;
 PERFORM 1 FROM public.admin_users a WHERE a.id=p_actor
  AND lower(a.role::text)='owner' AND lower(coalesce(a.status::text,''))='active'
  FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 v_status:=public.shadow_seller_admin_status_v1(p_store,p_actor,p_expected,p_target,p_reason);
 IF v_status IS DISTINCT FROM p_target THEN RAISE EXCEPTION 'SELLER_INVALID_DATABASE_RESPONSE'; END IF;
 RETURN jsonb_build_object('storeId',p_store,'status',v_status);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_admin_status_server_v1(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_admin_status_server_v1(uuid,uuid,text,text,text) TO service_role;
COMMIT;
