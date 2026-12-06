-- Batch 25. Read-only, service-role-only bounded storefront snapshot.
-- Caller must verify optional reader auth; null viewer is a genuine guest.
-- PDF intentionally null until canonical story/product and purchase policy are verified.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_public_server_v1(p_slug text,p_viewer uuid,p_story uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE;
 st public.shadow_seller_stores_v1%ROWTYPE;
 adult boolean:=false; cats jsonb; books jsonb;
BEGIN
 IF p_slug IS NULL OR p_slug !~ '^[a-z0-9][a-z0-9_-]{2,39}$' OR p_slug IN ('new','create','admin','settings','search','manage','api','me','null','undefined') THEN RAISE EXCEPTION 'SELLER_INVALID_SLUG'; END IF;
 SELECT * INTO p FROM public.shadow_seller_policy_v1 WHERE id=1;
 IF NOT FOUND OR p.enabled IS DISTINCT FROM true THEN RAISE EXCEPTION 'SELLER_DISABLED'; END IF;
 IF p.author_eligibility_mode<>'automatic' THEN RAISE EXCEPTION 'SELLER_AUTHOR_POLICY_NOT_READY'; END IF;
 IF p_viewer IS NOT NULL THEN
  SELECT coalesce(u.date_of_birth::date <= (CURRENT_DATE-interval '18 years')::date,false) INTO adult FROM public.users u WHERE u.id=p_viewer AND u.is_active IS TRUE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 END IF;
 SELECT s.* INTO st FROM public.shadow_seller_stores_v1 s JOIN public.users u ON u.id=s.owner_user_id AND u.is_active IS TRUE WHERE s.slug=p_slug AND s.status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_STORE_NOT_AVAILABLE'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'displayOrder',c.display_order) ORDER BY c.display_order,c.id),'[]'::jsonb) INTO cats
 FROM (SELECT id,name,display_order FROM public.shadow_seller_categories_v1 WHERE store_id=st.id ORDER BY display_order,id LIMIT 10) c;
 WITH eligible AS MATERIALIZED (
  SELECT b.story_id,b.story_length,b.promotion_description,b.display_order,s.title,s.cover_url,s.author_id,
   coalesce(nullif(btrim(ap.page_name),''),nullif(btrim(ap.page_username),'')) author_name,
   s.story_type,s.story_language,s.story_status,s.total_episodes,e.id first_episode_id,
   ARRAY(SELECT m.category_id FROM public.shadow_seller_category_books_v1 m WHERE m.store_id=b.store_id AND m.story_id=b.story_id ORDER BY m.category_id LIMIT 10) category_ids
  FROM public.shadow_seller_books_v1 b
  JOIN public.stories s ON s.id=b.story_id
  JOIN public.author_pages ap ON ap.id=s.author_id AND ap.user_id=s.user_id AND ap.status='active'
  JOIN LATERAL (SELECT ep.id FROM public.episodes ep WHERE ep.story_id=s.id AND ep.episode_number=1 AND ep.status='published' AND ep.deleted_at IS NULL AND (adult OR ep.is_adult IS NOT TRUE) AND (ep.first_published_at IS NULL OR ep.first_published_at<=statement_timestamp()) AND (ep.scheduled_at IS NULL OR ep.scheduled_at<=statement_timestamp()) ORDER BY ep.id LIMIT 1) e ON true
  WHERE b.store_id=st.id AND (p_story IS NULL OR b.story_id=p_story)
    AND public.shadow_seller_story_eligible_v1(b.story_id,p_viewer)
    AND s.title IS NOT NULL AND btrim(s.title)<>''
    AND coalesce(nullif(btrim(ap.page_name),''),nullif(btrim(ap.page_username),'')) IS NOT NULL
  ORDER BY b.display_order,b.story_id LIMIT CASE WHEN p_story IS NULL THEN 100 ELSE 1 END
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('storyId',q.story_id,'title',q.title,'coverUrl',q.cover_url,'authorId',q.author_id,'authorName',q.author_name,'storyType',q.story_type,'storyLanguage',q.story_language,'storyStatus',q.story_status,'totalEpisodes',q.total_episodes,'storyLength',q.story_length,'categoryIds',q.category_ids,'pdf',NULL::jsonb) || CASE WHEN p_story IS NOT NULL THEN jsonb_build_object('description',q.promotion_description,'firstEpisodeId',q.first_episode_id) ELSE '{}'::jsonb END ORDER BY q.display_order,q.story_id),'[]'::jsonb) INTO books FROM eligible q;
 IF p_story IS NOT NULL AND jsonb_array_length(books)<>1 THEN RAISE EXCEPTION 'SELLER_BOOK_NOT_FOUND'; END IF;
 RETURN jsonb_build_object('store',jsonb_build_object('slug',st.slug,'name',st.display_name,'bio',st.bio,'avatarUrl',st.avatar_url),'categories',cats,'items',books);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_public_server_v1(text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_public_server_v1(text,uuid,uuid) TO service_role;
COMMIT;
