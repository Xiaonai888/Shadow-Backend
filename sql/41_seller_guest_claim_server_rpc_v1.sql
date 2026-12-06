-- Batch 27: authenticated claim for provably newly registered readers only.
-- Existing-reader/reactivation and paid settlement are deliberately not enabled.
-- No client-supplied cycle, eligibility, buyer identity or purchase proof.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_guest_claim_server_v1(
 p_buyer uuid,p_story uuid,p_digest text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE;
 g public.shadow_seller_guest_sessions_v1%ROWTYPE;
 t public.shadow_seller_guest_touches_v1%ROWTYPE;
 a public.shadow_seller_attributions_v1%ROWTYPE;
 v_created timestamptz; v_eligible boolean:=false; n timestamptz;
BEGIN
 IF p_buyer IS NULL OR p_story IS NULL OR p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 p:=public.shadow_seller_require_enabled_v1();
 IF p.author_eligibility_mode<>'automatic' THEN RAISE EXCEPTION 'SELLER_AUTHOR_POLICY_NOT_READY'; END IF;
 SELECT u.created_at INTO v_created FROM public.users u WHERE u.id=p_buyer AND u.is_active IS TRUE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 -- Match internal claim lock order: policy -> buyer -> guest -> store.
 PERFORM public.shadow_seller_lock_buyer_v1(p_buyer);
 SELECT * INTO g FROM public.shadow_seller_guest_sessions_v1 WHERE session_digest=p_digest FOR UPDATE;
 n:=clock_timestamp();
 IF NOT FOUND OR g.expires_at<=n OR (g.claimed_by IS NOT NULL AND g.claimed_by<>p_buyer) THEN RETURN jsonb_build_object('tracked',false); END IF;
 SELECT * INTO t FROM public.shadow_seller_guest_touches_v1 WHERE session_digest=p_digest AND story_id=p_story;
 IF NOT FOUND OR t.expires_at<=n THEN RETURN jsonb_build_object('tracked',false); END IF;
 -- Account did not exist at the recorded click. Do not infer that older
 -- accounts never read a story from absent or retention-limited progress.
 -- Any already recorded unlock is conservatively ineligible for this claim.
 IF v_created IS NOT NULL AND v_created>=t.clicked_at AND v_created<=n
    AND public.shadow_seller_story_eligible_v1(p_story,p_buyer)
    AND EXISTS(SELECT 1 FROM public.shadow_seller_stores_v1 st
      JOIN public.users owner ON owner.id=st.owner_user_id AND owner.is_active IS TRUE
      JOIN public.shadow_seller_books_v1 b ON b.store_id=st.id AND b.story_id=p_story
      JOIN public.stories s ON s.id=b.story_id
      WHERE st.id=t.store_id AND st.status='active' AND st.owner_user_id<>p_buyer
      AND s.user_id<>p_buyer AND s.user_id<>st.owner_user_id
      AND (s.is_shadow_exclusive IS NOT TRUE OR s.exclusive_status='approved'))
    AND NOT EXISTS(SELECT 1 FROM public.episode_unlock_transactions x WHERE x.user_id=p_buyer AND x.story_id=p_story)
    AND NOT EXISTS(SELECT 1 FROM public.episode_unlocks u JOIN public.episodes e ON e.id=u.episode_id WHERE u.user_id=p_buyer AND e.story_id=p_story)
 THEN v_eligible:=true; END IF;
 -- Even an ineligible claim binds the cookie once and consumes that story
 -- via the existing function. No extension of original guest timestamps.
 a:=public.shadow_seller_claim_guest_v1(p_digest,p_buyer,p_story,'new_story',v_eligible);
 IF a.id IS NULL THEN RETURN jsonb_build_object('tracked',false); END IF;
 RETURN jsonb_build_object('tracked',true,'state',a.state);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_guest_claim_server_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_guest_claim_server_v1(uuid,uuid,text) TO service_role;
COMMIT;
