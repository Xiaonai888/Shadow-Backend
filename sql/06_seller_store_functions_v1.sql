-- Batch 02 / 06. Internal routines only; no client or service_role EXECUTE.
-- Future trusted adapter MUST authenticate canonical user and verify Cloudflare
-- avatar ownership before passing a URL. No public API or financial integration.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_require_enabled_v1()
RETURNS public.shadow_seller_policy_v1
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE;
BEGIN
 SELECT * INTO p FROM public.shadow_seller_policy_v1 WHERE id=1 FOR SHARE;
 IF NOT FOUND OR p.enabled IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'SELLER_DISABLED';
 END IF;
 RETURN p;
END; $$;

CREATE OR REPLACE FUNCTION public.shadow_seller_lock_owned_store_v1(p_owner uuid,p_store uuid)
RETURNS public.shadow_seller_stores_v1
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE s public.shadow_seller_stores_v1%ROWTYPE;
BEGIN
 PERFORM public.shadow_seller_require_enabled_v1();
 IF p_owner IS NULL OR p_store IS NULL OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_owner) THEN
  RAISE EXCEPTION 'SELLER_OWNER_INVALID';
 END IF;
 SELECT * INTO s FROM public.shadow_seller_stores_v1 WHERE id=p_store AND owner_user_id=p_owner FOR UPDATE;
 IF NOT FOUND OR s.status<>'active' THEN RAISE EXCEPTION 'SELLER_STORE_NOT_AVAILABLE'; END IF;
 RETURN s;
END; $$;

CREATE OR REPLACE FUNCTION public.shadow_seller_create_store_v1(p_owner uuid,p_slug text,p_name text,p_bio text,p_avatar_url text)
RETURNS public.shadow_seller_stores_v1
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE s public.shadow_seller_stores_v1%ROWTYPE;
BEGIN
 PERFORM public.shadow_seller_require_enabled_v1();
 IF p_owner IS NULL OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_owner) THEN RAISE EXCEPTION 'SELLER_OWNER_INVALID'; END IF;
 IF p_slug IS NULL OR p_name IS NULL OR char_length(p_slug)>40 OR char_length(p_name)>50 OR char_length(coalesce(p_bio,''))>250 OR char_length(coalesce(p_avatar_url,''))>2048 THEN RAISE EXCEPTION 'SELLER_PROFILE_INVALID'; END IF;
 -- Serialize creation for this owner; unique slug also guards different owners.
 PERFORM pg_advisory_xact_lock(hashtextextended('shadow_seller_create:'||p_owner::text,0));
 SELECT * INTO s FROM public.shadow_seller_stores_v1 WHERE owner_user_id=p_owner;
 IF FOUND THEN RAISE EXCEPTION 'SELLER_STORE_ALREADY_EXISTS'; END IF;
 INSERT INTO public.shadow_seller_stores_v1(owner_user_id,slug,display_name,bio,avatar_url)
 VALUES(p_owner,lower(btrim(p_slug)),btrim(p_name),coalesce(p_bio,''),p_avatar_url) RETURNING * INTO s;
 RETURN s;
END; $$;

CREATE OR REPLACE FUNCTION public.shadow_seller_update_store_v1(p_owner uuid,p_store uuid,p_name text,p_bio text,p_avatar_url text)
RETURNS public.shadow_seller_stores_v1
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE s public.shadow_seller_stores_v1%ROWTYPE;
BEGIN
 PERFORM public.shadow_seller_lock_owned_store_v1(p_owner,p_store);
 IF p_name IS NULL OR char_length(p_name)>50 OR char_length(coalesce(p_bio,''))>250 OR char_length(coalesce(p_avatar_url,''))>2048 THEN RAISE EXCEPTION 'SELLER_PROFILE_INVALID'; END IF;
 -- Slug intentionally immutable in this batch to preserve shared links.
 UPDATE public.shadow_seller_stores_v1 SET display_name=btrim(p_name),bio=coalesce(p_bio,''),avatar_url=p_avatar_url,updated_at=greatest(created_at,clock_timestamp()) WHERE id=p_store RETURNING * INTO s;
 RETURN s;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_require_enabled_v1(),public.shadow_seller_lock_owned_store_v1(uuid,uuid),public.shadow_seller_create_store_v1(uuid,text,text,text,text),public.shadow_seller_update_store_v1(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
