-- Batch 02 / 07. Internal, invoker-only. All catalog mutations share the
-- owned-store row lock, serializing slot allocation, edits and category links.
-- p_eligible is a TRUSTED adapter result, never supplied by an API client.
-- Adapter must verify published/available story and author consent policy.
-- No financial events, no modification of original stories or referral tables.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_save_book_v1(p_owner uuid,p_store uuid,p_story uuid,p_description text,p_length text,p_order integer,p_categories uuid[],p_eligible boolean)
RETURNS public.shadow_seller_books_v1
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE b public.shadow_seller_books_v1%ROWTYPE; v_slot smallint; p public.shadow_seller_policy_v1%ROWTYPE; v_cats uuid[];
BEGIN
 p:=public.shadow_seller_require_enabled_v1();
 PERFORM public.shadow_seller_lock_owned_store_v1(p_owner,p_store);
 IF p_eligible IS DISTINCT FROM true OR p_story IS NULL OR NOT EXISTS(SELECT 1 FROM public.stories s WHERE s.id=p_story) THEN RAISE EXCEPTION 'SELLER_STORY_INELIGIBLE'; END IF;
 IF p_description IS NULL OR char_length(p_description)>2000 OR p_length IS NULL OR p_length NOT IN ('unspecified','short','long') OR p_order IS NULL OR p_order NOT BETWEEN 0 AND 1000000 THEN RAISE EXCEPTION 'SELLER_BOOK_INVALID'; END IF;
 -- Empty array clears categories; NULL is rejected to avoid accidental clearing.
 IF p_categories IS NULL OR cardinality(p_categories)>10 OR coalesce(array_ndims(p_categories),1)<>1 THEN RAISE EXCEPTION 'SELLER_CATEGORIES_INVALID'; END IF;
 IF array_position(p_categories,NULL::uuid) IS NOT NULL THEN RAISE EXCEPTION 'SELLER_CATEGORIES_INVALID'; END IF;
 SELECT coalesce(array_agg(DISTINCT x),ARRAY[]::uuid[]) INTO v_cats FROM unnest(p_categories) AS u(x);
 IF EXISTS(SELECT 1 FROM unnest(v_cats) AS u(x) WHERE NOT EXISTS(SELECT 1 FROM public.shadow_seller_categories_v1 c WHERE c.store_id=p_store AND c.id=u.x)) THEN RAISE EXCEPTION 'SELLER_CATEGORY_NOT_OWNED'; END IF;
 SELECT * INTO b FROM public.shadow_seller_books_v1 WHERE store_id=p_store AND story_id=p_story;
 IF FOUND THEN
  UPDATE public.shadow_seller_books_v1 SET promotion_description=p_description,story_length=p_length,display_order=p_order,updated_at=greatest(created_at,clock_timestamp()) WHERE store_id=p_store AND story_id=p_story RETURNING * INTO b;
 ELSE
  IF (SELECT count(*) FROM public.shadow_seller_books_v1 WHERE store_id=p_store)>=p.book_limit THEN RAISE EXCEPTION 'SELLER_BOOK_LIMIT'; END IF;
  SELECT g.n::smallint INTO v_slot FROM generate_series(1,p.book_limit) g(n) WHERE NOT EXISTS(SELECT 1 FROM public.shadow_seller_books_v1 x WHERE x.store_id=p_store AND x.slot_no=g.n) ORDER BY g.n LIMIT 1;
  IF v_slot IS NULL THEN RAISE EXCEPTION 'SELLER_BOOK_LIMIT'; END IF;
  INSERT INTO public.shadow_seller_books_v1(store_id,story_id,slot_no,promotion_description,story_length,display_order) VALUES(p_store,p_story,v_slot,p_description,p_length,p_order) RETURNING * INTO b;
 END IF;
 DELETE FROM public.shadow_seller_category_books_v1 WHERE store_id=p_store AND story_id=p_story AND NOT(category_id=ANY(v_cats));
 INSERT INTO public.shadow_seller_category_books_v1(store_id,category_id,story_id) SELECT p_store,u.x,p_story FROM unnest(v_cats) u(x) ON CONFLICT(store_id,category_id,story_id) DO NOTHING;
 RETURN b;
END; $$;

CREATE OR REPLACE FUNCTION public.shadow_seller_remove_book_v1(p_owner uuid,p_store uuid,p_story uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.shadow_seller_lock_owned_store_v1(p_owner,p_store);
 IF p_story IS NULL THEN RAISE EXCEPTION 'SELLER_BOOK_INVALID'; END IF;
 DELETE FROM public.shadow_seller_books_v1 WHERE store_id=p_store AND story_id=p_story;
 RETURN FOUND; -- category links cascade; attribution history has no listing FK
END; $$;

CREATE OR REPLACE FUNCTION public.shadow_seller_save_category_v1(p_owner uuid,p_store uuid,p_category uuid,p_name text,p_order integer)
RETURNS public.shadow_seller_categories_v1
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE; c public.shadow_seller_categories_v1%ROWTYPE; v_slot smallint;
BEGIN
 p:=public.shadow_seller_require_enabled_v1();
 PERFORM public.shadow_seller_lock_owned_store_v1(p_owner,p_store);
 IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 30 OR lower(btrim(p_name)) IN ('all','pdf') OR p_order IS NULL OR p_order NOT BETWEEN 0 AND 1000000 THEN RAISE EXCEPTION 'SELLER_CATEGORY_INVALID'; END IF;
 IF p_category IS NOT NULL THEN
  UPDATE public.shadow_seller_categories_v1 SET name=btrim(p_name),display_order=p_order WHERE store_id=p_store AND id=p_category RETURNING * INTO c;
  IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_CATEGORY_NOT_OWNED'; END IF;
 ELSE
  IF (SELECT count(*) FROM public.shadow_seller_categories_v1 WHERE store_id=p_store)>=p.category_limit THEN RAISE EXCEPTION 'SELLER_CATEGORY_LIMIT'; END IF;
  SELECT g.n::smallint INTO v_slot FROM generate_series(1,10) g(n) WHERE NOT EXISTS(SELECT 1 FROM public.shadow_seller_categories_v1 x WHERE x.store_id=p_store AND x.slot_no=g.n) ORDER BY g.n LIMIT 1;
  IF v_slot IS NULL THEN RAISE EXCEPTION 'SELLER_CATEGORY_LIMIT'; END IF;
  INSERT INTO public.shadow_seller_categories_v1(store_id,slot_no,name,display_order) VALUES(p_store,v_slot,btrim(p_name),p_order) RETURNING * INTO c;
 END IF;
 RETURN c;
END; $$;

CREATE OR REPLACE FUNCTION public.shadow_seller_remove_category_v1(p_owner uuid,p_store uuid,p_category uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.shadow_seller_lock_owned_store_v1(p_owner,p_store);
 IF p_category IS NULL THEN RAISE EXCEPTION 'SELLER_CATEGORY_INVALID'; END IF;
 DELETE FROM public.shadow_seller_categories_v1 WHERE store_id=p_store AND id=p_category;
 RETURN FOUND; -- deletes only membership links, never books
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_save_book_v1(uuid,uuid,uuid,text,text,integer,uuid[],boolean),public.shadow_seller_remove_book_v1(uuid,uuid,uuid),public.shadow_seller_save_category_v1(uuid,uuid,uuid,text,integer),public.shadow_seller_remove_category_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
