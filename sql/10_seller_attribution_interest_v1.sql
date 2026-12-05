-- Batch 03 / 10. Mark real reading activity, not a page impression.
-- Internal caller verifies actual reader activity and live source eligibility.
-- No extension on repeat reads; no money or wallet mutation.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_record_interest_v1(p_buyer uuid,p_store uuid,p_story uuid,p_verified_read boolean)
RETURNS public.shadow_seller_attributions_v1 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE; a public.shadow_seller_attributions_v1%ROWTYPE; v_now timestamptz;
BEGIN
 p:=public.shadow_seller_require_enabled_v1();
 IF p_buyer IS NULL OR p_store IS NULL OR p_story IS NULL OR p_verified_read IS DISTINCT FROM true THEN RETURN NULL; END IF;
 PERFORM public.shadow_seller_lock_buyer_v1(p_buyer);
 -- Same lock order as click: policy -> buyer -> store -> attribution.
 PERFORM 1 FROM public.shadow_seller_stores_v1 WHERE id=p_store AND status='active' FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.shadow_seller_books_v1 WHERE store_id=p_store AND story_id=p_story) THEN RETURN NULL; END IF;
 SELECT * INTO a FROM public.shadow_seller_attributions_v1 WHERE buyer_user_id=p_buyer AND story_id=p_story AND store_id=p_store AND state IN ('clicked','interested','active') FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 v_now:=clock_timestamp();
 IF a.expires_at<=v_now THEN
  UPDATE public.shadow_seller_attributions_v1 SET state='expired',closed_at=v_now,updated_at=greatest(updated_at,v_now) WHERE id=a.id;
  RETURN NULL;
 END IF;
 IF a.state<>'clicked' THEN RETURN a; END IF;
 IF a.cycle_kind NOT IN ('new_story','reactivation') THEN RETURN NULL; END IF;
 IF (SELECT count(*) FROM public.shadow_seller_attributions_v1 WHERE buyer_user_id=p_buyer AND state='interested' AND expires_at>v_now)>=p.interested_limit THEN RETURN a; END IF;
 UPDATE public.shadow_seller_attributions_v1 SET state='interested',interested_at=v_now,expires_at=clicked_at+interested_days*interval '24 hours',updated_at=greatest(updated_at,v_now) WHERE id=a.id RETURNING * INTO a;
 RETURN a;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_record_interest_v1(uuid,uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
