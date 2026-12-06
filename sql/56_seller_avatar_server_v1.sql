-- Server-only finalized R2 avatar registration. No policy activation or money writes.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_seller_avatar_assets_v1 (
 object_key text PRIMARY KEY,
 owner_user_id uuid NOT NULL,
 store_id uuid NOT NULL REFERENCES public.shadow_seller_stores_v1(id) ON DELETE RESTRICT,
 public_url text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS shadow_seller_avatar_owner_created_v1 ON public.shadow_seller_avatar_assets_v1(owner_user_id,created_at DESC);
ALTER TABLE public.shadow_seller_avatar_assets_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_avatar_assets_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_avatar_assets_v1 FROM PUBLIC,anon,authenticated,service_role;
-- Only a trusted backend may call after a verified, immutable R2 copy.
CREATE OR REPLACE FUNCTION public.shadow_seller_avatar_server_v1(p_action text,p_user uuid,p_key text DEFAULT NULL,p_url text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.shadow_seller_stores_v1%ROWTYPE;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('check','register') OR p_user IS NULL THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 PERFORM public.shadow_seller_require_enabled_v1();
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user AND is_active IS TRUE) THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 SELECT * INTO s FROM public.shadow_seller_stores_v1 WHERE owner_user_id=p_user FOR UPDATE;
 IF NOT FOUND OR s.status<>'active' THEN RAISE EXCEPTION 'SELLER_STORE_NOT_AVAILABLE'; END IF;
 IF (SELECT count(*) FROM public.shadow_seller_avatar_assets_v1 WHERE owner_user_id=p_user AND created_at>=clock_timestamp()-interval '24 hours')>=10 THEN RAISE EXCEPTION 'SELLER_AVATAR_RATE_LIMIT'; END IF;
 IF p_action='check' THEN
  IF p_key IS NOT NULL OR p_url IS NOT NULL THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 ELSE
  IF p_key IS NULL OR p_url IS NULL OR char_length(p_url)>2048 OR p_url !~ '^https://[^/?#[:space:]]+(/[^?#[:space:]]*)?$'
   OR p_key !~ ('^seller-stores/avatars/'||p_user::text||'/[0-9]{10,16}-[0-9a-f-]{36}\.(jpg|png|webp)$')
   OR right(p_url,char_length(p_key)+1)<>'/'||p_key THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
  INSERT INTO public.shadow_seller_avatar_assets_v1(object_key,owner_user_id,store_id,public_url) VALUES(p_key,p_user,s.id,p_url);
 END IF;
 RETURN jsonb_build_object('ok',true,'storeId',s.id);
END; $$;
-- The original catalog RPC continues to handle every other action. This bridge
-- accepts a changed avatar only if it was finalized for the same owner/store.
CREATE OR REPLACE FUNCTION public.shadow_seller_avatar_update_server_v1(p_user uuid,p_store uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.shadow_seller_stores_v1%ROWTYPE; v_url text;
BEGIN
 IF p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>16000 THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 IF NOT(p_payload ?& ARRAY['name','bio','avatarUrl']) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) k WHERE k NOT IN ('name','bio','avatarUrl'))
 OR jsonb_typeof(p_payload->'name')<>'string' OR jsonb_typeof(p_payload->'bio')<>'string' OR jsonb_typeof(p_payload->'avatarUrl') NOT IN ('null','string') THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 IF p_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user AND is_active IS TRUE) THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 s:=public.shadow_seller_lock_owned_store_v1(p_user,p_store);
 v_url:=p_payload->>'avatarUrl';
 IF v_url IS NULL OR v_url IS NOT DISTINCT FROM s.avatar_url THEN
  RETURN public.shadow_seller_catalog_server_v1('update',p_user,p_store,p_payload);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.shadow_seller_avatar_assets_v1 a WHERE a.owner_user_id=p_user AND a.store_id=p_store AND a.public_url=v_url) THEN RAISE EXCEPTION 'SELLER_AVATAR_NOT_READY'; END IF;
 s:=public.shadow_seller_update_store_v1(p_user,p_store,p_payload->>'name',p_payload->>'bio',v_url);
 RETURN jsonb_build_object('id',s.id,'slug',s.slug,'name',s.display_name,'bio',s.bio,'avatarUrl',s.avatar_url,'status',s.status,'createdAt',s.created_at,'updatedAt',s.updated_at);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_avatar_server_v1(text,uuid,text,text),public.shadow_seller_avatar_update_server_v1(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_avatar_server_v1(text,uuid,text,text),public.shadow_seller_avatar_update_server_v1(uuid,uuid,jsonb) TO service_role;
COMMIT;
