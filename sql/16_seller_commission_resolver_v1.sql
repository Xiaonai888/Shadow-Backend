-- Batch 04 / 16. Internal allocation resolver, NO settlement or activation.
-- Must be called only by a future canonical payment transaction. p_source_key for
-- episodes MUST exactly match existing referral source_unlock_key. All flags and
-- amounts MUST originate from trusted server/payment records, never request body.
-- Caller must dedupe the canonical sale, lock/verify source, then settle atomically.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_resolve_commission_v1(
 p_kind text,p_source_key text,p_buyer uuid,p_story uuid,p_author uuid,
 p_original numeric,p_paid numeric,p_author_amount numeric,p_purchased_at timestamptz,
 p_referral_eligible boolean,p_seller_eligible boolean)
RETURNS TABLE (allocation text,recipient_user_id uuid,attribution_id uuid,amount numeric,reason text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_seller public.shadow_seller_policy_v1%ROWTYPE;
 v_ref public.shadow_referral_commissions_v1%ROWTYPE;
 v_old public.shadow_seller_commissions_v1%ROWTYPE;
 v_a public.shadow_seller_attributions_v1%ROWTYPE;
 v_ref_enabled boolean; v_referrer uuid; v_now timestamptz; v_amount numeric; v_store uuid;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('episode','pdf') OR p_source_key IS NULL OR char_length(p_source_key) NOT BETWEEN 1 AND 250 OR p_source_key<>btrim(p_source_key)
 OR p_buyer IS NULL OR p_story IS NULL OR p_author IS NULL OR p_purchased_at IS NULL OR NOT isfinite(p_purchased_at) OR p_purchased_at>clock_timestamp() THEN RAISE EXCEPTION 'SELLER_COMMISSION_INVALID_SOURCE'; END IF;
 -- Validate amounts even when disabled. This call does not allocate anything.
 PERFORM public.shadow_seller_commission_amount_v1(p_kind,'unconfirmed',p_original,p_paid,p_author_amount);
 -- Match legacy Referral lock for episode unlock; independent namespace for PDF.
 IF p_kind='episode' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_unlock:'||p_source_key,0));
  SELECT * INTO v_ref FROM public.shadow_referral_commissions_v1 WHERE source_unlock_key=p_source_key;
 ELSE
  PERFORM pg_advisory_xact_lock(hashtextextended('shadow_seller_pdf:'||p_source_key,0));
 END IF;
 SELECT * INTO v_old FROM public.shadow_seller_commissions_v1 c WHERE c.sale_kind=p_kind AND c.source_key=p_source_key;
 IF v_ref.id IS NOT NULL AND v_old.id IS NOT NULL THEN RAISE EXCEPTION 'SELLER_REFERRAL_DOUBLE_ALLOCATION'; END IF;
 IF v_ref.id IS NOT NULL THEN
  IF v_ref.reader_id<>p_buyer OR v_ref.author_id<>p_author OR v_ref.original_price_diamonds<>p_original OR v_ref.actual_paid_diamonds<>p_paid OR v_ref.original_author_income_diamonds<>p_author_amount OR v_ref.unlocked_at<>p_purchased_at THEN RAISE EXCEPTION 'SELLER_REFERRAL_REPLAY_MISMATCH'; END IF;
  SELECT l.referrer_id INTO STRICT v_referrer FROM public.shadow_referral_links_v1 l WHERE l.reader_id=p_buyer;
  RETURN QUERY SELECT 'referral'::text,v_referrer,NULL::uuid,v_ref.commission_diamonds,'existing_do_not_credit_again'::text; RETURN;
 END IF;
 IF v_old.id IS NOT NULL THEN
  IF v_old.buyer_user_id<>p_buyer OR v_old.story_id<>p_story OR v_old.author_user_id<>p_author OR v_old.original_amount<>p_original OR v_old.paid_amount<>p_paid OR v_old.original_author_amount<>p_author_amount OR v_old.purchased_at<>p_purchased_at THEN RAISE EXCEPTION 'SELLER_COMMISSION_REPLAY_MISMATCH'; END IF;
  RETURN QUERY SELECT 'seller'::text,v_old.seller_user_id,v_old.attribution_id,v_old.commission_amount,'existing_do_not_credit_again'::text; RETURN;
 END IF;
 -- Keep legacy referral eligibility and precedence. PDF is not a referral unlock.
 IF p_kind='episode' THEN
  SELECT enabled INTO v_ref_enabled FROM public.shadow_referral_policy_v1 WHERE id=1 FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_REFERRAL_POLICY_MISSING'; END IF;
  IF v_ref_enabled AND p_referral_eligible IS TRUE AND p_paid*2>p_original THEN
   v_referrer:=public.shadow_referral_active_referrer_v1(p_buyer,p_purchased_at);
   IF v_referrer IS NOT NULL THEN
    IF p_author_amount<p_paid*0.10 THEN RAISE EXCEPTION 'REFERRAL_AUTHOR_ALLOCATION_TOO_LOW'; END IF;
    RETURN QUERY SELECT 'referral'::text,v_referrer,NULL::uuid,p_paid*0.10,'referral_priority'::text; RETURN;
   END IF;
  END IF;
 END IF;
 SELECT * INTO v_seller FROM public.shadow_seller_policy_v1 WHERE id=1 FOR SHARE;
 IF NOT FOUND OR v_seller.enabled IS DISTINCT FROM true OR v_seller.author_eligibility_mode='unconfirmed' OR p_seller_eligible IS DISTINCT FROM true THEN
  RETURN QUERY SELECT 'none'::text,NULL::uuid,NULL::uuid,0::numeric,'seller_disabled_or_ineligible'::text; RETURN;
 END IF;
 v_amount:=public.shadow_seller_commission_amount_v1(p_kind,v_seller.seller_discount_eligibility_mode,p_original,p_paid,p_author_amount);
 IF v_amount=0 THEN RETURN QUERY SELECT 'none'::text,NULL::uuid,NULL::uuid,0::numeric,'discount_or_amount_ineligible'::text; RETURN; END IF;
 PERFORM public.shadow_seller_lock_buyer_v1(p_buyer);
 SELECT a.store_id INTO v_store FROM public.shadow_seller_attributions_v1 a WHERE a.buyer_user_id=p_buyer AND a.story_id=p_story AND a.state IN ('clicked','interested','active');
 IF FOUND THEN
  PERFORM 1 FROM public.shadow_seller_stores_v1 s WHERE s.id=v_store AND s.status='active' FOR SHARE;
  IF FOUND THEN
   SELECT a.* INTO v_a FROM public.shadow_seller_attributions_v1 a WHERE a.buyer_user_id=p_buyer AND a.story_id=p_story AND a.store_id=v_store AND a.state IN ('clicked','interested','active') FOR UPDATE;
   v_now:=clock_timestamp();
   IF FOUND AND v_a.clicked_at<=p_purchased_at AND v_a.expires_at>v_now AND (v_a.interested_at IS NULL OR v_a.interested_at<=p_purchased_at) AND (v_a.activated_at IS NULL OR v_a.activated_at<=p_purchased_at) AND v_a.seller_user_id<>p_buyer AND v_a.cycle_kind IN ('new_story','reactivation')
    AND EXISTS(SELECT 1 FROM public.users u WHERE u.id=v_a.seller_user_id)
    AND (v_a.state='active' OR EXISTS(SELECT 1 FROM public.shadow_seller_books_v1 b WHERE b.store_id=v_store AND b.story_id=p_story)) THEN
    RETURN QUERY SELECT 'seller'::text,v_a.seller_user_id,v_a.id,v_amount,'seller_candidate_requires_atomic_settlement'::text; RETURN;
   END IF;
  END IF;
 END IF;
 RETURN QUERY SELECT 'none'::text,NULL::uuid,NULL::uuid,0::numeric,'no_valid_attribution'::text;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_resolve_commission_v1(text,text,uuid,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.shadow_seller_resolve_commission_v1(text,text,uuid,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean,boolean) IS 'Internal live allocation candidate; no journal, activation, or wallet mutation. Future canonical transaction must use identical lock/key, verify source/eligibility, and never independently call both settlement paths. Direct-purchase and historical replay adapters remain pending.';
COMMIT;
