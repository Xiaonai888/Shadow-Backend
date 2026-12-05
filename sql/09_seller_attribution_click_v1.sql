-- Batch 03 / 09. Authenticated buyer attribution only, internal routines.
-- Caller MUST verify canonical authenticated buyer, live story/author eligibility,
-- and prior purchase/activity history for p_cycle. Never trust client flags.
-- Direct-purchase and anonymous claim are intentionally deferred; no money moves.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_lock_buyer_v1(p_buyer uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF p_buyer IS NULL THEN RAISE EXCEPTION 'SELLER_BUYER_REQUIRED'; END IF;
 -- Buyer-wide lock serializes all pair transitions and both pending limits.
 PERFORM pg_advisory_xact_lock(hashtextextended('shadow_seller_buyer:'||p_buyer::text,0));
END; $$;

CREATE OR REPLACE FUNCTION public.shadow_seller_record_click_v1(p_buyer uuid,p_store uuid,p_story uuid,p_cycle text,p_eligible boolean)
RETURNS public.shadow_seller_attributions_v1 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE; a public.shadow_seller_attributions_v1%ROWTYPE;
 s public.shadow_seller_stores_v1%ROWTYPE; v_now timestamptz; v_active_days integer;
BEGIN
 p:=public.shadow_seller_require_enabled_v1();
 IF p_buyer IS NULL OR p_store IS NULL OR p_story IS NULL OR p_cycle IS NULL OR p_cycle NOT IN ('new_story','reactivation') OR p_eligible IS DISTINCT FROM true THEN RETURN NULL; END IF;
 PERFORM public.shadow_seller_lock_buyer_v1(p_buyer);
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_buyer) OR NOT EXISTS(SELECT 1 FROM public.stories WHERE id=p_story) THEN RETURN NULL; END IF;
 SELECT * INTO s FROM public.shadow_seller_stores_v1 WHERE id=p_store AND status='active' FOR SHARE;
 IF NOT FOUND OR s.owner_user_id=p_buyer OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=s.owner_user_id) THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.shadow_seller_books_v1 WHERE store_id=p_store AND story_id=p_story) THEN RETURN NULL; END IF;
 -- Store share lock serializes against catalog changes (Batch 02 takes FOR UPDATE).
 v_now:=clock_timestamp();
 SELECT * INTO a FROM public.shadow_seller_attributions_v1 WHERE buyer_user_id=p_buyer AND story_id=p_story AND state IN ('clicked','interested','active') FOR UPDATE;
 IF FOUND THEN
  IF a.expires_at>v_now THEN
   IF a.store_id=p_store THEN RETURN a; END IF;
   RETURN NULL; -- first valid seller wins; do not reveal another seller's row
  END IF;
  UPDATE public.shadow_seller_attributions_v1 SET state='expired',closed_at=v_now,updated_at=greatest(updated_at,v_now) WHERE id=a.id;
 END IF;
 -- An activated cycle is never reusable; an expired unconverted click is reusable.
 IF EXISTS(SELECT 1 FROM public.shadow_seller_attributions_v1 WHERE buyer_user_id=p_buyer AND story_id=p_story AND cycle_kind=p_cycle AND activated_at IS NOT NULL) THEN RETURN NULL; END IF;
 -- Do not create a fresh first-purchase cycle after any activated reactivation.
 IF p_cycle='new_story' AND EXISTS(SELECT 1 FROM public.shadow_seller_attributions_v1 WHERE buyer_user_id=p_buyer AND story_id=p_story AND activated_at IS NOT NULL) THEN RETURN NULL; END IF;
 IF (SELECT count(*) FROM public.shadow_seller_attributions_v1 WHERE buyer_user_id=p_buyer AND state='clicked' AND expires_at>v_now)>=p.pending_limit THEN RETURN NULL; END IF;
 v_active_days:=CASE WHEN p_cycle='reactivation' THEN p.reactivation_days ELSE p.active_days END;
 INSERT INTO public.shadow_seller_attributions_v1(buyer_user_id,story_id,store_id,seller_user_id,cycle_kind,state,clicked_at,expires_at,click_days,interested_days,active_days,created_at,updated_at)
 VALUES(p_buyer,p_story,p_store,s.owner_user_id,p_cycle,'clicked',v_now,v_now+p.click_days*interval '24 hours',p.click_days,p.interested_days,v_active_days,v_now,v_now) RETURNING * INTO a;
 RETURN a;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_lock_buyer_v1(uuid),public.shadow_seller_record_click_v1(uuid,uuid,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
