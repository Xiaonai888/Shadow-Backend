-- Batch 26: collect anonymous first-touch only. No buyer claim, paid sale,
-- qualified-read mutation or commission. Install without enabling the policy.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_guest_click_server_v1(
 p_slug text,p_story uuid,p_digest text,p_cookie_expires timestamptz)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE; v_store uuid;
BEGIN
 IF p_slug IS NULL OR p_slug !~ '^[a-z0-9][a-z0-9_-]{2,39}$'
 OR p_slug IN ('new','create','admin','settings','search','manage','api','me','null','undefined')
 OR p_story IS NULL OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$'
 OR p_cookie_expires IS NULL OR p_cookie_expires<=clock_timestamp()
 OR p_cookie_expires>clock_timestamp()+interval '720 hours' THEN
  RAISE EXCEPTION 'SELLER_INVALID_INPUT';
 END IF;
 p:=public.shadow_seller_require_enabled_v1();
 IF p.author_eligibility_mode<>'automatic' THEN RAISE EXCEPTION 'SELLER_AUTHOR_POLICY_NOT_READY'; END IF;
 -- Resolve the store ID in the database; never accept a store ID/eligibility
 -- flag from HTTP. Do not lock the store ahead of the internal guest-session lock.
 SELECT st.id INTO v_store
 FROM public.shadow_seller_stores_v1 st
 JOIN public.users u ON u.id=st.owner_user_id AND u.is_active IS TRUE
 JOIN public.shadow_seller_books_v1 b ON b.store_id=st.id AND b.story_id=p_story
 JOIN public.stories s ON s.id=b.story_id
 WHERE st.slug=p_slug AND st.status='active'
  AND (s.is_shadow_exclusive IS NOT TRUE OR s.exclusive_status='approved')
  AND public.shadow_seller_story_eligible_v1(p_story,NULL::uuid);
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN public.shadow_seller_remember_guest_v1(p_digest,p_cookie_expires,v_store,p_story,true);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_guest_click_server_v1(text,uuid,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_guest_click_server_v1(text,uuid,text,timestamptz) TO service_role;
COMMIT;
