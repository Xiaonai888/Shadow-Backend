-- Fixed service-role RPC. Only search metadata and seller catalog writes.
-- No wallet, original story/episode mutation, payments or public grants.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_story_catalog_server_v1(p_action text,p_user uuid,p_store uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE; b public.shadow_seller_books_v1%ROWTYPE;
 v_story uuid; v_categories uuid[]; v_terms text[]; v_language text; v_result jsonb; v_count integer;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('search','save_book') OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>16000 THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 IF p_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user AND is_active IS TRUE) THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 p:=public.shadow_seller_require_enabled_v1();
 IF p.author_eligibility_mode<>'automatic' THEN RAISE EXCEPTION 'SELLER_AUTHOR_POLICY_NOT_READY'; END IF;
 IF p_store IS NULL OR NOT EXISTS(SELECT 1 FROM public.shadow_seller_stores_v1 WHERE id=p_store AND owner_user_id=p_user AND status='active') THEN RAISE EXCEPTION 'SELLER_STORE_NOT_AVAILABLE'; END IF;
 IF p_action='search' THEN
  IF NOT(p_payload ?& ARRAY['terms','language']) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) k WHERE k NOT IN ('terms','language')) THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
  IF jsonb_typeof(p_payload->'terms')<>'array' OR jsonb_typeof(p_payload->'language')<>'string' THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
  IF jsonb_array_length(p_payload->'terms')>8 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_payload->'terms') x WHERE jsonb_typeof(x)<>'string') THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_payload->'terms') t WHERE char_length(btrim(t)) NOT BETWEEN 1 AND 120 OR strpos(t,'%')>0 OR strpos(t,'_')>0 OR strpos(t,chr(92))>0) THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
  v_language:=p_payload->>'language';
  IF v_language NOT IN ('all','Khmer','English','Chinese','Japanese','Korean') THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
  SELECT coalesce(array_agg(DISTINCT '%'||t||'%'),ARRAY[]::text[]) INTO v_terms FROM jsonb_array_elements_text(p_payload->'terms') t;
  IF cardinality(v_terms)=0 THEN RETURN jsonb_build_object('items','[]'::jsonb,'scanLimitReached',false); END IF;
  -- The shared Smart Search module supplies sanitized variants; SQL only
  -- retrieves a bounded candidate set. No new full-text index or cache.
  WITH candidates AS MATERIALIZED (
   SELECT s.id,s.title,s.cover_url,s.author_id,s.story_type,s.story_language,s.story_status,s.total_episodes,s.total_views
   FROM public.stories s WHERE s.status='published' AND s.deleted_at IS NULL
    AND (v_language='all' OR s.story_language::text=v_language) AND s.title ILIKE ANY(v_terms)
   ORDER BY s.total_views DESC NULLS LAST,s.id LIMIT 60
  ), eligible AS MATERIALIZED (
   SELECT * FROM candidates c WHERE public.shadow_seller_story_eligible_v1(c.id,p_user)
  )
  SELECT (SELECT count(*) FROM candidates),coalesce(jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'coverUrl',e.cover_url,'authorId',e.author_id,'storyType',e.story_type,'storyLanguage',e.story_language,'storyStatus',e.story_status,'totalEpisodes',e.total_episodes,'totalViews',e.total_views) ORDER BY e.total_views DESC NULLS LAST,e.id),'[]'::jsonb) INTO v_count,v_result FROM eligible e;
  RETURN jsonb_build_object('items',v_result,'scanLimitReached',v_count=60);
 END IF;
 IF NOT(p_payload ?& ARRAY['storyId','description','storyLength','displayOrder','categoryIds']) OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_payload) k WHERE k NOT IN ('storyId','description','storyLength','displayOrder','categoryIds')) THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 IF jsonb_typeof(p_payload->'storyId')<>'string' OR jsonb_typeof(p_payload->'description')<>'string' OR jsonb_typeof(p_payload->'storyLength')<>'string' OR jsonb_typeof(p_payload->'displayOrder')<>'number' OR jsonb_typeof(p_payload->'categoryIds')<>'array' THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 IF (p_payload->>'displayOrder') !~ '^(0|[1-9][0-9]{0,6})$' OR jsonb_array_length(p_payload->'categoryIds')>10 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_payload->'categoryIds') x WHERE jsonb_typeof(x)<>'string') THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 v_story:=(p_payload->>'storyId')::uuid;
 SELECT coalesce(array_agg(DISTINCT t::uuid),ARRAY[]::uuid[]) INTO v_categories FROM jsonb_array_elements_text(p_payload->'categoryIds') t;
 -- Lock policy -> store -> canonical story/author -> episode, and check again
 -- in this same transaction before writing. Never trust a client eligibility flag.
 PERFORM public.shadow_seller_lock_owned_store_v1(p_user,p_store);
 PERFORM 1 FROM public.stories s JOIN public.author_pages ap ON ap.id=s.author_id AND ap.user_id=s.user_id JOIN public.users au ON au.id=s.user_id WHERE s.id=v_story FOR SHARE OF s,ap,au;
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_STORY_INELIGIBLE'; END IF;
 PERFORM 1 FROM public.episodes e WHERE e.story_id=v_story AND e.episode_number=1 ORDER BY e.id FOR SHARE OF e;
 IF NOT FOUND OR NOT public.shadow_seller_story_eligible_v1(v_story,p_user) THEN RAISE EXCEPTION 'SELLER_STORY_INELIGIBLE'; END IF;
 b:=public.shadow_seller_save_book_v1(p_user,p_store,v_story,p_payload->>'description',p_payload->>'storyLength',(p_payload->>'displayOrder')::integer,v_categories,true);
 RETURN jsonb_build_object('storyId',b.story_id,'description',b.promotion_description,'storyLength',b.story_length,'displayOrder',b.display_order,'categoryIds',v_categories,'updatedAt',b.updated_at);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_story_catalog_server_v1(text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_story_catalog_server_v1(text,uuid,uuid,jsonb) TO service_role;
COMMIT;
