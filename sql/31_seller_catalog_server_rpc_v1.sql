-- Batch 23. Fixed-action catalog bridge, service role only. No payment writes.
-- Avatar changes to a new URL, story eligibility and search require separately
-- verified adapters. Never accept a client eligibility flag.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_catalog_server_v1(p_action text,p_user uuid,p_store uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE; s public.shadow_seller_stores_v1%ROWTYPE;
 c public.shadow_seller_categories_v1%ROWTYPE; a jsonb; allowed text[]; required text[];
 v_page integer; v_category uuid; v_url text; v_count integer;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('create','update','books','categories','save_category','remove_category','remove_book') THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 IF p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>16000 THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 IF p_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user AND u.is_active IS TRUE) THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 p:=public.shadow_seller_require_enabled_v1();
 CASE p_action
 WHEN 'create' THEN allowed:=ARRAY['slug','name','bio','avatarUrl']; required:=allowed;
 WHEN 'update' THEN allowed:=ARRAY['name','bio','avatarUrl']; required:=allowed;
 WHEN 'books' THEN allowed:=ARRAY['page','categoryId']; required:=allowed;
 WHEN 'categories' THEN allowed:=ARRAY[]::text[]; required:=allowed;
 WHEN 'save_category' THEN allowed:=ARRAY['categoryId','name','displayOrder']; required:=allowed;
 WHEN 'remove_category' THEN allowed:=ARRAY['categoryId']; required:=allowed;
 WHEN 'remove_book' THEN allowed:=ARRAY['storyId']; required:=allowed;
 END CASE;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) k WHERE NOT(k=ANY(allowed))) OR NOT(p_payload ?& required) THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 IF p_action='create' THEN
  IF p_store IS NOT NULL OR p_payload->'avatarUrl' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'SELLER_AVATAR_NOT_READY'; END IF;
  IF jsonb_typeof(p_payload->'slug')<>'string' OR jsonb_typeof(p_payload->'name')<>'string' OR jsonb_typeof(p_payload->'bio')<>'string' THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
  s:=public.shadow_seller_create_store_v1(p_user,p_payload->>'slug',p_payload->>'name',p_payload->>'bio',NULL);
 ELSE
  -- Shared policy -> owned store lock order, also used by internal writes.
  s:=public.shadow_seller_lock_owned_store_v1(p_user,p_store);
  IF p_action='update' THEN
   IF jsonb_typeof(p_payload->'name')<>'string' OR jsonb_typeof(p_payload->'bio')<>'string' OR jsonb_typeof(p_payload->'avatarUrl') NOT IN ('null','string') THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
   v_url:=p_payload->>'avatarUrl';
   IF v_url IS NOT NULL AND v_url IS DISTINCT FROM s.avatar_url THEN RAISE EXCEPTION 'SELLER_AVATAR_NOT_READY'; END IF;
   s:=public.shadow_seller_update_store_v1(p_user,p_store,p_payload->>'name',p_payload->>'bio',v_url);
  ELSIF p_action='save_category' THEN
   IF jsonb_typeof(p_payload->'categoryId') NOT IN ('null','string') OR jsonb_typeof(p_payload->'name')<>'string' OR jsonb_typeof(p_payload->'displayOrder')<>'number' THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
   c:=public.shadow_seller_save_category_v1(p_user,p_store,(p_payload->>'categoryId')::uuid,p_payload->>'name',(p_payload->>'displayOrder')::integer);
   RETURN jsonb_build_object('id',c.id,'name',c.name,'displayOrder',c.display_order);
  ELSIF p_action='remove_category' THEN
   IF jsonb_typeof(p_payload->'categoryId')<>'string' THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
   RETURN jsonb_build_object('removed',public.shadow_seller_remove_category_v1(p_user,p_store,(p_payload->>'categoryId')::uuid));
  ELSIF p_action='remove_book' THEN
   IF jsonb_typeof(p_payload->'storyId')<>'string' THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
   RETURN jsonb_build_object('removed',public.shadow_seller_remove_book_v1(p_user,p_store,(p_payload->>'storyId')::uuid));
  ELSIF p_action='categories' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'name',q.name,'displayOrder',q.display_order) ORDER BY q.display_order,q.id),'[]'::jsonb) INTO a FROM (SELECT id,name,display_order FROM public.shadow_seller_categories_v1 WHERE store_id=p_store ORDER BY display_order,id LIMIT 10) q;
   RETURN a;
  ELSIF p_action='books' THEN
   IF jsonb_typeof(p_payload->'page')<>'number' OR jsonb_typeof(p_payload->'categoryId') NOT IN ('null','string') THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
   v_page:=(p_payload->>'page')::integer; v_category:=(p_payload->>'categoryId')::uuid;
   IF v_page NOT BETWEEN 1 AND 999999 THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
   IF v_category IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.shadow_seller_categories_v1 WHERE store_id=p_store AND id=v_category) THEN RAISE EXCEPTION 'SELLER_CATEGORY_NOT_OWNED'; END IF;
   -- Match existing seller API page size; bounded by the 100-book store cap.
   WITH page AS MATERIALIZED (
    SELECT b.story_id,b.promotion_description,b.story_length,b.display_order,b.updated_at,
    ARRAY(SELECT m.category_id FROM public.shadow_seller_category_books_v1 m WHERE m.store_id=b.store_id AND m.story_id=b.story_id ORDER BY m.category_id LIMIT 10) category_ids
    FROM public.shadow_seller_books_v1 b WHERE b.store_id=p_store AND (v_category IS NULL OR EXISTS(SELECT 1 FROM public.shadow_seller_category_books_v1 m WHERE m.store_id=b.store_id AND m.story_id=b.story_id AND m.category_id=v_category))
    ORDER BY b.display_order,b.story_id LIMIT 21 OFFSET (v_page-1)*20
   ), top_rows AS (SELECT * FROM page ORDER BY display_order,story_id LIMIT 20)
   SELECT (SELECT count(*) FROM page),coalesce(jsonb_agg(jsonb_build_object('storyId',q.story_id,'description',q.promotion_description,'storyLength',q.story_length,'displayOrder',q.display_order,'categoryIds',q.category_ids,'updatedAt',q.updated_at) ORDER BY q.display_order,q.story_id),'[]'::jsonb) INTO v_count,a FROM top_rows q;
   RETURN jsonb_build_object('items',a,'page',v_page,'pageSize',20,'hasNext',v_count>20);
  END IF;
 END IF;
 RETURN jsonb_build_object('id',s.id,'slug',s.slug,'name',s.display_name,'bio',s.bio,'avatarUrl',s.avatar_url,'status',s.status,'createdAt',s.created_at,'updatedAt',s.updated_at);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_catalog_server_v1(text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_catalog_server_v1(text,uuid,uuid,jsonb) TO service_role;
COMMIT;
