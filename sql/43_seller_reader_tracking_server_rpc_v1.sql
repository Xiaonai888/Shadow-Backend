-- Batch 28: existing attribution continuation and qualified-view interest.
-- Never call interest from a public client route or reading_progress.
-- The trusted Backend must verify reader session, existing episode access and
-- counted=true from record_episode_view_v2 in qualified mode before calling.
-- No creation of new existing-reader attribution; no financial mutations.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_reader_tracking_server_v1(
 p_action text,p_buyer uuid,p_story uuid,p_slug text,p_episode uuid,p_view_started_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE;
 a public.shadow_seller_attributions_v1%ROWTYPE; n timestamptz; adult boolean;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('resume','interest') OR p_buyer IS NULL OR p_story IS NULL
 OR (p_action='resume' AND (p_slug IS NULL OR p_slug !~ '^[a-z0-9][a-z0-9_-]{2,39}$' OR p_episode IS NOT NULL OR p_view_started_at IS NOT NULL))
 OR (p_action='interest' AND (p_slug IS NOT NULL OR p_episode IS NULL OR p_view_started_at IS NULL)) THEN
  RAISE EXCEPTION 'SELLER_INVALID_INPUT';
 END IF;
 p:=public.shadow_seller_require_enabled_v1();
 IF p.author_eligibility_mode<>'automatic' THEN RAISE EXCEPTION 'SELLER_AUTHOR_POLICY_NOT_READY'; END IF;
 SELECT coalesce(u.date_of_birth::date <= (CURRENT_DATE-interval '18 years')::date,false) INTO adult
 FROM public.users u WHERE u.id=p_buyer AND u.is_active IS TRUE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 PERFORM public.shadow_seller_lock_buyer_v1(p_buyer);
 n:=clock_timestamp();
 -- Resolve only an already established attribution. Never select another seller.
 SELECT x.* INTO a FROM public.shadow_seller_attributions_v1 x
 JOIN public.shadow_seller_stores_v1 st ON st.id=x.store_id AND st.owner_user_id=x.seller_user_id
 JOIN public.users owner ON owner.id=st.owner_user_id AND owner.is_active IS TRUE
 JOIN public.shadow_seller_books_v1 b ON b.store_id=st.id AND b.story_id=x.story_id
 JOIN public.stories s ON s.id=b.story_id
 WHERE x.buyer_user_id=p_buyer AND x.story_id=p_story
 AND x.state IN ('clicked','interested','active') AND x.expires_at>n
 AND st.status='active' AND (p_action='interest' OR st.slug=p_slug)
 AND st.owner_user_id<>p_buyer AND s.user_id<>p_buyer AND s.user_id<>st.owner_user_id
 AND (s.is_shadow_exclusive IS NOT TRUE OR s.exclusive_status='approved')
 AND public.shadow_seller_story_eligible_v1(p_story,p_buyer)
 FOR SHARE OF st;
 IF NOT FOUND THEN RETURN jsonb_build_object('tracked',false); END IF;
 IF p_action='resume' THEN RETURN jsonb_build_object('tracked',true,'state',a.state); END IF;
 -- Only a recent server-started read after the original click may advance it.
 -- Database clock is authoritative; tolerate at most five seconds clock skew.
 IF p_view_started_at<a.clicked_at OR p_view_started_at>=a.expires_at
 OR p_view_started_at<n-interval '2 minutes' OR p_view_started_at>n+interval '5 seconds'
 OR NOT EXISTS(SELECT 1 FROM public.episodes e WHERE e.id=p_episode AND e.story_id=p_story
  AND e.status='published' AND e.deleted_at IS NULL
  AND (e.first_published_at IS NULL OR e.first_published_at<=n)
  AND (e.scheduled_at IS NULL OR e.scheduled_at<=n)
  AND (adult OR e.is_adult IS NOT TRUE)) THEN
  RETURN jsonb_build_object('tracked',false);
 END IF;
 IF a.state='clicked' THEN
  a:=public.shadow_seller_record_interest_v1(p_buyer,a.store_id,p_story,true);
 END IF;
 IF a.id IS NULL OR a.state NOT IN ('clicked','interested','active') THEN RETURN jsonb_build_object('tracked',false); END IF;
 RETURN jsonb_build_object('tracked',true,'state',a.state);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_reader_tracking_server_v1(text,uuid,uuid,text,uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_reader_tracking_server_v1(text,uuid,uuid,text,uuid,timestamptz) TO service_role;
COMMIT;
