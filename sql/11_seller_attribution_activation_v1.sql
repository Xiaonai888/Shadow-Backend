-- Batch 03 / 11. Internal activation primitive ONLY; not a settlement function.
-- DO NOT call until a future canonical payment transaction verifies funding,
-- discount eligibility, referral priority, source key, author allocation,
-- buyer/story and successful purchase, and records commission atomically.
-- Never expose this routine through an API or call it after payment separately.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_activate_attribution_v1(p_buyer uuid,p_story uuid,p_attribution uuid,p_verified_sale boolean)
RETURNS public.shadow_seller_attributions_v1 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE a public.shadow_seller_attributions_v1%ROWTYPE; v_store uuid; v_now timestamptz;
BEGIN
 PERFORM public.shadow_seller_require_enabled_v1();
 IF p_buyer IS NULL OR p_story IS NULL OR p_attribution IS NULL OR p_verified_sale IS DISTINCT FROM true THEN RETURN NULL; END IF;
 PERFORM public.shadow_seller_lock_buyer_v1(p_buyer);
 SELECT store_id INTO v_store FROM public.shadow_seller_attributions_v1 WHERE id=p_attribution AND buyer_user_id=p_buyer AND story_id=p_story AND state IN ('clicked','interested','active');
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.shadow_seller_stores_v1 WHERE id=v_store AND status='active' FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO a FROM public.shadow_seller_attributions_v1 WHERE id=p_attribution AND buyer_user_id=p_buyer AND story_id=p_story AND state IN ('clicked','interested','active') FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 v_now:=clock_timestamp();
 IF a.expires_at<=v_now THEN
  UPDATE public.shadow_seller_attributions_v1 SET state='expired',closed_at=v_now,updated_at=greatest(updated_at,v_now) WHERE id=a.id;
  RETURN NULL;
 END IF;
 IF a.cycle_kind NOT IN ('new_story','reactivation') THEN RETURN NULL; END IF;
 -- A previously activated attribution survives listing removal; no new activation
 -- for a removed listing. Caller must independently verify current eligibility.
 IF a.state='active' THEN RETURN a; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.shadow_seller_books_v1 WHERE store_id=v_store AND story_id=p_story) THEN RETURN NULL; END IF;
 UPDATE public.shadow_seller_attributions_v1 SET state='active',activated_at=v_now,expires_at=v_now+active_days*interval '24 hours',updated_at=greatest(updated_at,v_now) WHERE id=a.id RETURNING * INTO a;
 RETURN a;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_activate_attribution_v1(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
