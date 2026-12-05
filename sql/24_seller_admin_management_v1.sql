-- Internal admin moderation only. No direct RPC; no balance or attribution changes.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_seller_admin_actions_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 store_id uuid NOT NULL REFERENCES public.shadow_seller_stores_v1(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL,
 old_status text NOT NULL CHECK(old_status IN ('active','suspended')),
 new_status text NOT NULL CHECK(new_status IN ('active','suspended')),
 reason text NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(old_status<>new_status)
);
CREATE INDEX IF NOT EXISTS shadow_seller_admin_actions_page_v1 ON public.shadow_seller_admin_actions_v1(store_id,created_at DESC,id DESC);
ALTER TABLE public.shadow_seller_admin_actions_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_admin_actions_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_admin_actions_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.shadow_seller_admin_actions_v1 TO service_role;
CREATE OR REPLACE FUNCTION public.shadow_seller_admin_status_v1(p_store uuid,p_actor uuid,p_expected text,p_target text,p_reason text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE s public.shadow_seller_stores_v1%ROWTYPE;
BEGIN
 IF p_store IS NULL OR p_actor IS NULL OR p_expected IS NULL OR p_target IS NULL OR p_expected NOT IN ('active','suspended') OR p_target NOT IN ('active','suspended') OR p_expected=p_target OR p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'SELLER_ADMIN_INVALID_ACTION'; END IF;
 -- Existing catalog and settlement use the same store row lock. A suspension
 -- cannot interleave with a new attribution or settlement holding FOR SHARE.
 SELECT * INTO s FROM public.shadow_seller_stores_v1 WHERE id=p_store FOR UPDATE;
 IF NOT FOUND OR s.status='closed' THEN RAISE EXCEPTION 'SELLER_STORE_NOT_AVAILABLE'; END IF;
 IF s.status<>p_expected THEN RAISE EXCEPTION 'SELLER_ADMIN_STATUS_CHANGED'; END IF;
 UPDATE public.shadow_seller_stores_v1 SET status=p_target,updated_at=greatest(updated_at,clock_timestamp()) WHERE id=p_store;
 INSERT INTO public.shadow_seller_admin_actions_v1(store_id,actor_id,old_status,new_status,reason) VALUES(p_store,p_actor,p_expected,p_target,btrim(p_reason));
 RETURN p_target;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_admin_status_v1(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.shadow_seller_admin_status_v1(uuid,uuid,text,text,text) IS 'Trusted admin adapter must authorize actor, verify step-up and call in a transaction. No cancellation of earned funds or prior attribution; suspended stores cannot receive new commissions through existing resolver.';
COMMIT;
