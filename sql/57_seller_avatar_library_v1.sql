-- Read-only Store photo library. No changes to author/reader photos or upload policy.
BEGIN;
CREATE INDEX IF NOT EXISTS shadow_seller_avatar_store_history_v1
 ON public.shadow_seller_avatar_assets_v1(owner_user_id,store_id,created_at DESC,object_key DESC);
CREATE OR REPLACE FUNCTION public.shadow_seller_avatar_library_server_v1(p_user uuid,p_store uuid,p_page integer DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_current text; v_total integer; v_items jsonb;
BEGIN
 IF p_user IS NULL OR p_store IS NULL OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 12
 THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 PERFORM public.shadow_seller_require_enabled_v1();
 IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_user AND is_active IS TRUE)
 THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 SELECT s.avatar_url INTO v_current FROM public.shadow_seller_stores_v1 s
 WHERE s.id=p_store AND s.owner_user_id=p_user AND s.status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_STORE_NOT_AVAILABLE'; END IF;
 WITH library AS MATERIALIZED (
   SELECT object_key,public_url,created_at
   FROM public.shadow_seller_avatar_assets_v1
   WHERE owner_user_id=p_user AND store_id=p_store
   ORDER BY created_at DESC,object_key DESC LIMIT 100
 ), batch AS (
   SELECT * FROM library ORDER BY created_at DESC,object_key DESC
   LIMIT 9 OFFSET (p_page-1)*9
 )
 SELECT (SELECT count(*) FROM library),
   COALESCE(jsonb_agg(jsonb_build_object('id',object_key,'imageUrl',public_url)
   ORDER BY created_at DESC,object_key DESC),'[]'::jsonb)
 INTO v_total,v_items FROM batch;
 RETURN jsonb_build_object('items',v_items,'total',v_total,'page',p_page,
   'hasNext',v_total>p_page*9,'currentAvatarUrl',v_current);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_avatar_library_server_v1(uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_avatar_library_server_v1(uuid,uuid,integer) TO service_role;
COMMIT;

-- Verify after running:
SELECT to_regprocedure('public.shadow_seller_avatar_library_server_v1(uuid,uuid,integer)') IS NOT NULL AS avatar_library_ready;
