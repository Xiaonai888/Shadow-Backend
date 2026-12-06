-- Internal candidate. Only the combined canonical earning writer may call this
-- in the same transaction as the author_earnings INSERT. Referral is handled
-- by the legacy writer, whose author ID is an author_page ID, not a user ID.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_prepare_episode_earning_v1(p_earning public.author_earnings)
RETURNS public.author_earnings LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE e public.author_earnings%ROWTYPE:=p_earning; t public.episode_unlock_transactions%ROWTYPE;
 p public.shadow_seller_policy_v1%ROWTYPE; q record; v_ref_enabled boolean; v_gross numeric; v_tax numeric;
BEGIN
 IF e.metadata ? 'shadow_referral_v1' OR e.metadata ? 'shadow_seller_v1' THEN RAISE EXCEPTION 'SELLER_EARNING_ALREADY_ADJUSTED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_unlock:'||e.unlock_transaction_id::text,0));
 IF EXISTS(SELECT 1 FROM public.author_earnings WHERE unlock_transaction_id=e.unlock_transaction_id) THEN RAISE EXCEPTION 'SELLER_EARNING_ALREADY_EXISTS'; END IF;
 -- A pre-existing commission without its canonical earning is an anomaly.
 IF EXISTS(SELECT 1 FROM public.shadow_referral_commissions_v1 WHERE source_unlock_key=e.unlock_transaction_id::text)
 OR EXISTS(SELECT 1 FROM public.shadow_seller_commissions_v1 WHERE sale_kind='episode' AND source_key=e.unlock_transaction_id::text) THEN RAISE EXCEPTION 'SELLER_ORPHAN_COMMISSION_REVIEW_REQUIRED'; END IF;
 SELECT enabled INTO v_ref_enabled FROM public.shadow_referral_policy_v1 WHERE id=1 FOR SHARE;
 SELECT * INTO p FROM public.shadow_seller_policy_v1 WHERE id=1 FOR SHARE;
 IF NOT FOUND OR NOT p.enabled OR p.author_eligibility_mode<>'automatic' OR p.seller_discount_eligibility_mode<>'same_as_referral' THEN RETURN e; END IF;
 IF NOT public.shadow_seller_episode_funding_proof_v1(e) THEN RETURN e; END IF;
 SELECT * INTO STRICT t FROM public.episode_unlock_transactions WHERE id=e.unlock_transaction_id;
 -- Never ask the seller resolver to allocate legacy referral: author identity
 -- differs between the two journals. The caller routes that case separately.
 IF v_ref_enabled IS TRUE AND public.shadow_referral_active_referrer_v1(e.reader_id,t.created_at) IS NOT NULL THEN RETURN e; END IF;
 PERFORM public.shadow_seller_lock_buyer_v1(e.reader_id);
 IF NOT EXISTS(SELECT 1 FROM public.shadow_seller_attributions_v1 a
  JOIN public.shadow_seller_stores_v1 st ON st.id=a.store_id AND st.owner_user_id=a.seller_user_id AND st.status='active'
  JOIN public.users u ON u.id=a.seller_user_id AND u.is_active IS TRUE
  WHERE a.buyer_user_id=e.reader_id AND a.story_id=e.story_id AND a.seller_user_id<>e.author_user_id
   AND a.state IN ('clicked','interested','active') AND a.clicked_at<=t.created_at AND a.expires_at>clock_timestamp()
   AND (a.state='active' OR EXISTS(SELECT 1 FROM public.shadow_seller_books_v1 b WHERE b.store_id=a.store_id AND b.story_id=a.story_id))) THEN RETURN e; END IF;
 IF public.shadow_seller_commission_amount_v1('episode',p.seller_discount_eligibility_mode,e.original_diamonds,e.paid_diamonds,e.author_earned_diamonds)=0 THEN RETURN e; END IF;
 -- Same formula and precision as existing Referral earning adapter.
 IF e.diamond_to_usd_rate IS NULL OR e.diamond_to_usd_rate<=0 OR e.withholding_percent IS NULL OR e.withholding_percent NOT BETWEEN 0 AND 100
 OR e.author_gross_usd IS DISTINCT FROM round(e.author_earned_diamonds*e.diamond_to_usd_rate,6)
 OR e.withholding_amount_usd IS DISTINCT FROM round(CASE WHEN e.withholding_enabled THEN e.author_earned_diamonds*e.diamond_to_usd_rate*e.withholding_percent/100 ELSE 0 END,6)
 OR e.author_net_payout_usd IS NULL OR abs(e.author_net_payout_usd-(e.author_gross_usd-e.withholding_amount_usd))>0.000001 THEN RAISE EXCEPTION 'SELLER_AUTHOR_PAYOUT_FORMULA_MISMATCH'; END IF;
 SELECT * INTO STRICT q FROM public.shadow_seller_settle_commission_v1('episode',t.id::text,e.reader_id,e.story_id,e.author_user_id,e.original_diamonds,e.paid_diamonds,e.author_earned_diamonds,t.created_at,false,true,NULL::numeric,NULL::text);
 IF q.allocation='none' THEN RETURN e; END IF;
 IF q.allocation IS DISTINCT FROM 'seller' OR q.new_allocation IS DISTINCT FROM true OR q.native_commission IS DISTINCT FROM e.paid_diamonds*0.10 OR q.wallet_diamonds IS DISTINCT FROM q.native_commission OR q.native_commission>e.author_earned_diamonds THEN RAISE EXCEPTION 'SELLER_ALLOCATION_MISMATCH'; END IF;
 e.metadata:=coalesce(e.metadata,'{}'::jsonb)||jsonb_build_object('shadow_seller_v1',jsonb_build_object('source_unlock_key',t.id::text,'commission_diamonds',q.native_commission,'original_author_diamonds',e.author_earned_diamonds,'commission_bps',1000));
 e.author_earned_diamonds:=e.author_earned_diamonds-q.native_commission;
 v_gross:=round(e.author_earned_diamonds*e.diamond_to_usd_rate,6);
 v_tax:=round(CASE WHEN e.withholding_enabled THEN e.author_earned_diamonds*e.diamond_to_usd_rate*e.withholding_percent/100 ELSE 0 END,6);
 e.author_gross_usd:=v_gross; e.withholding_amount_usd:=v_tax; e.author_net_payout_usd:=greatest(0,v_gross-v_tax);
 RETURN e;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_prepare_episode_earning_v1(public.author_earnings) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
