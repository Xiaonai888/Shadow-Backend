-- Internal only. Caller verifies signed guest cookie, origin, rate limits, buyer
-- session, canonical listing/author/age eligibility and purchase/read history.
-- No direct-purchase cycle, no wallet writes, no new public RPC grants.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_remember_guest_v1(p_digest text,p_cookie_expires timestamptz,p_store uuid,p_story uuid,p_eligible boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE; g public.shadow_seller_guest_sessions_v1%ROWTYPE; t public.shadow_seller_guest_touches_v1%ROWTYPE; n timestamptz; e timestamptz;
BEGIN
 p:=public.shadow_seller_require_enabled_v1();
 n:=clock_timestamp();
 IF p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' OR p_cookie_expires IS NULL OR p_cookie_expires<=n OR p_cookie_expires>n+interval '720 hours' OR p_store IS NULL OR p_story IS NULL OR p_eligible IS DISTINCT FROM true THEN RETURN false; END IF;
 INSERT INTO public.shadow_seller_guest_sessions_v1(session_digest,created_at,expires_at) VALUES(p_digest,n,p_cookie_expires) ON CONFLICT(session_digest) DO NOTHING;
 SELECT * INTO g FROM public.shadow_seller_guest_sessions_v1 WHERE session_digest=p_digest FOR UPDATE;
 n:=clock_timestamp();
 IF NOT FOUND OR g.claimed_by IS NOT NULL OR g.expires_at<=n OR g.expires_at<>p_cookie_expires THEN RETURN false; END IF;
 PERFORM 1 FROM public.shadow_seller_stores_v1 s JOIN public.users u ON u.id=s.owner_user_id AND u.is_active IS TRUE WHERE s.id=p_store AND s.status='active' FOR SHARE OF s;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.shadow_seller_books_v1 WHERE store_id=p_store AND story_id=p_story) OR NOT EXISTS(SELECT 1 FROM public.stories WHERE id=p_story AND status='published' AND deleted_at IS NULL) THEN RETURN false; END IF;
 n:=clock_timestamp();
 IF g.expires_at<=n THEN RETURN false; END IF;
 SELECT * INTO t FROM public.shadow_seller_guest_touches_v1 WHERE session_digest=p_digest AND story_id=p_story;
 IF FOUND AND t.expires_at>n THEN RETURN t.store_id=p_store; END IF;
 DELETE FROM public.shadow_seller_guest_touches_v1 WHERE session_digest=p_digest AND expires_at<=n;
 IF (SELECT count(*) FROM public.shadow_seller_guest_touches_v1 WHERE session_digest=p_digest)>=least(p.pending_limit,20) THEN RETURN false; END IF;
 e:=least(g.expires_at,n+p.click_days*interval '24 hours');
 IF e<=n THEN RETURN false; END IF;
 INSERT INTO public.shadow_seller_guest_touches_v1(session_digest,story_id,store_id,clicked_at,expires_at,click_days,interested_days,active_days,reactivation_days)
 VALUES(p_digest,p_story,p_store,n,e,p.click_days,p.interested_days,p.active_days,p.reactivation_days);
 RETURN true;
END; $$;

CREATE OR REPLACE FUNCTION public.shadow_seller_claim_guest_v1(p_digest text,p_buyer uuid,p_story uuid,p_cycle text,p_eligible boolean)
RETURNS public.shadow_seller_attributions_v1 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE; g public.shadow_seller_guest_sessions_v1%ROWTYPE; t public.shadow_seller_guest_touches_v1%ROWTYPE; a public.shadow_seller_attributions_v1%ROWTYPE; n timestamptz; existing_id uuid; cd integer; ind integer; ad integer;
BEGIN
 p:=public.shadow_seller_require_enabled_v1();
 IF p_digest IS NULL OR p_digest !~ '^[0-9a-f]{64}$' OR p_buyer IS NULL OR p_story IS NULL THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_buyer AND is_active IS TRUE) THEN RETURN NULL; END IF;
 PERFORM public.shadow_seller_lock_buyer_v1(p_buyer);
 SELECT * INTO g FROM public.shadow_seller_guest_sessions_v1 WHERE session_digest=p_digest FOR UPDATE;
 n:=clock_timestamp();
 IF NOT FOUND OR g.expires_at<=n OR (g.claimed_by IS NOT NULL AND g.claimed_by<>p_buyer) THEN RETURN NULL; END IF;
 SELECT * INTO t FROM public.shadow_seller_guest_touches_v1 WHERE session_digest=p_digest AND story_id=p_story;
 IF NOT FOUND OR t.expires_at<=n THEN RETURN NULL; END IF;
 -- Bind once to a verified account, even if the requested sale is ineligible.
 IF g.claimed_by IS NULL THEN
  UPDATE public.shadow_seller_guest_sessions_v1 SET claimed_by=p_buyer,claimed_at=n WHERE session_digest=p_digest;
 END IF;
 IF p_eligible IS DISTINCT FROM true OR p_cycle IS NULL OR p_cycle NOT IN ('new_story','reactivation') THEN
  DELETE FROM public.shadow_seller_guest_touches_v1 WHERE session_digest=p_digest AND story_id=p_story;
  RETURN NULL;
 END IF;
 -- Only a newly inserted attribution may inherit the original guest timestamp.
 -- Never shorten or extend an existing buyer attribution, even on replay.
 SELECT id INTO existing_id FROM public.shadow_seller_attributions_v1 WHERE buyer_user_id=p_buyer AND story_id=p_story AND state IN ('clicked','interested','active') AND expires_at>n;
 cd:=least(t.click_days,p.click_days); ind:=least(t.interested_days,p.interested_days);
 ad:=CASE WHEN p_cycle='reactivation' THEN least(t.reactivation_days,p.reactivation_days) ELSE least(t.active_days,p.active_days) END;
 IF t.clicked_at+cd*interval '24 hours'<=n THEN
  DELETE FROM public.shadow_seller_guest_touches_v1 WHERE session_digest=p_digest AND story_id=p_story;
  RETURN NULL;
 END IF;
 a:=public.shadow_seller_record_click_v1(p_buyer,t.store_id,p_story,p_cycle,true);
 IF a.id IS NOT NULL AND (existing_id IS NULL OR a.id<>existing_id) THEN
  -- The existing function sets created_at at claim time; retain it for audit.
  -- Recheck expiry after acquiring store/attribution locks. Roll back if crossed.
  IF least(t.expires_at,g.expires_at,t.clicked_at+cd*interval '24 hours')<=clock_timestamp() OR a.state<>'clicked' THEN RAISE EXCEPTION 'SELLER_GUEST_CLAIM_EXPIRED'; END IF;
  UPDATE public.shadow_seller_attributions_v1 SET clicked_at=t.clicked_at,expires_at=t.clicked_at+cd*interval '24 hours',click_days=cd,interested_days=ind,active_days=ad WHERE id=a.id RETURNING * INTO a;
 END IF;
 DELETE FROM public.shadow_seller_guest_touches_v1 WHERE session_digest=p_digest AND story_id=p_story;
 RETURN a;
END; $$;

CREATE OR REPLACE FUNCTION public.shadow_seller_purge_guests_v1(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE n integer;
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>500 THEN RAISE EXCEPTION 'SELLER_INVALID_LIMIT'; END IF;
 WITH expired AS (SELECT session_digest FROM public.shadow_seller_guest_sessions_v1 WHERE expires_at<=clock_timestamp() ORDER BY expires_at,session_digest LIMIT p_limit FOR UPDATE SKIP LOCKED)
 DELETE FROM public.shadow_seller_guest_sessions_v1 g USING expired e WHERE g.session_digest=e.session_digest;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_remember_guest_v1(text,timestamptz,uuid,uuid,boolean),public.shadow_seller_claim_guest_v1(text,uuid,uuid,text,boolean),public.shadow_seller_purge_guests_v1(integer) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
