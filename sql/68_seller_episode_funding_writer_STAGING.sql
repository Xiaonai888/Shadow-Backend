-- STAGING ONLY. Replaces SQL 46's internal writer, preserving SQL 47/48 RPC
-- contract. No direct RPC grants or activation; existing Referral untouched.
-- Safe when pasted into production: the entire installation is skipped unless the
-- existing explicit staging gate is present. Do NOT set it on production.
BEGIN;
DO $seller_install$
BEGIN
 IF current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN RAISE NOTICE 'SKIPPED_STAGING_ONLY: no schema or writer changes applied';
  RETURN; END IF;
 IF EXISTS (SELECT 1 FROM public.shadow_seller_policy_v1 WHERE enabled) THEN RAISE EXCEPTION 'SELLER_POLICY_MUST_BE_DISABLED'; END IF;
 IF to_regprocedure('public.shadow_seller_funding_quote_v2(text,numeric,numeric,numeric,numeric,numeric,numeric)') IS NULL THEN RAISE EXCEPTION 'SELLER_FUNDING_SCHEMA_REQUIRED'; END IF;
 IF (SELECT count(*) FROM pg_attribute WHERE attrelid=to_regclass('public.shadow_seller_commissions_v1') AND attnum>0 AND NOT attisdropped AND attname IN ('funding_source','original_platform_amount','stage_share_percent_at_sale','author_share_percent_at_sale','net_platform_amount')) <> 5 THEN RAISE EXCEPTION 'SELLER_FUNDING_SCHEMA_REQUIRED'; END IF;
CREATE OR REPLACE FUNCTION public.shadow_seller_prepare_episode_earning_v1(p_earning public.author_earnings)
RETURNS public.author_earnings LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE e public.author_earnings%ROWTYPE:=p_earning; t public.episode_unlock_transactions%ROWTYPE;
 p public.shadow_seller_policy_v1%ROWTYPE; q record; f record; c public.shadow_seller_commissions_v1%ROWTYPE;
 v_ref_enabled boolean; v_gross numeric; v_tax numeric; v_stage numeric; v_original_author numeric; v_original_platform numeric;
BEGIN
 IF e.metadata ? 'shadow_referral_v1' OR e.metadata ? 'shadow_seller_v1' THEN RAISE EXCEPTION 'SELLER_EARNING_ALREADY_ADJUSTED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_unlock:'||e.unlock_transaction_id::text,0));
 IF EXISTS(SELECT 1 FROM public.author_earnings WHERE unlock_transaction_id=e.unlock_transaction_id) THEN RAISE EXCEPTION 'SELLER_EARNING_ALREADY_EXISTS'; END IF;
 IF EXISTS(SELECT 1 FROM public.shadow_referral_commissions_v1 WHERE source_unlock_key=e.unlock_transaction_id::text)
 OR EXISTS(SELECT 1 FROM public.shadow_seller_commissions_v1 WHERE sale_kind='episode' AND source_key=e.unlock_transaction_id::text) THEN RAISE EXCEPTION 'SELLER_ORPHAN_COMMISSION_REVIEW_REQUIRED'; END IF;
 SELECT enabled INTO v_ref_enabled FROM public.shadow_referral_policy_v1 WHERE id=1 FOR SHARE;
 SELECT * INTO p FROM public.shadow_seller_policy_v1 WHERE id=1 FOR SHARE;
 IF NOT FOUND OR NOT p.enabled OR p.author_eligibility_mode<>'automatic' OR p.seller_discount_eligibility_mode<>'same_as_referral' THEN RETURN e; END IF;
 IF NOT public.shadow_seller_episode_funding_proof_v1(e) THEN RETURN e; END IF;
 SELECT * INTO STRICT t FROM public.episode_unlock_transactions WHERE id=e.unlock_transaction_id;
 IF v_ref_enabled IS TRUE AND public.shadow_referral_active_referrer_v1(e.reader_id,t.created_at) IS NOT NULL THEN RETURN e; END IF;
 -- Use the canonical earning calculation's Stage and effective share, never
 -- infer Stage from the money split or assume a missing Stage is 50%.
 -- Historical/queued purchase Stage snapshot still needs staging verification.
 IF jsonb_typeof(e.metadata->'quest_share_percent') IS DISTINCT FROM 'number'
 OR jsonb_typeof(e.metadata->'effective_author_share_percent') IS DISTINCT FROM 'number' THEN RETURN e; END IF;
 v_stage:=(e.metadata->>'quest_share_percent')::numeric;
 IF (e.metadata->>'effective_author_share_percent')::numeric IS DISTINCT FROM e.author_share_percent THEN RAISE EXCEPTION 'SELLER_SHARE_SNAPSHOT_MISMATCH'; END IF;
 v_original_author:=e.author_earned_diamonds; v_original_platform:=e.platform_earned_diamonds;
 IF v_original_author+v_original_platform IS DISTINCT FROM e.net_paid_diamonds THEN RAISE EXCEPTION 'SELLER_REVENUE_SPLIT_MISMATCH'; END IF;
 SELECT * INTO STRICT f FROM public.shadow_seller_funding_quote_v2('episode',e.original_diamonds,e.paid_diamonds,v_original_author,v_original_platform,v_stage,e.author_share_percent);
 IF f.funding_source='none' THEN RETURN e; END IF;
 -- Existing settlement primitive requires author amount >= commission; this
 -- remains true for the normal 50/50 split when platform can fund it.
 IF public.shadow_seller_commission_amount_v1('episode',p.seller_discount_eligibility_mode,e.original_diamonds,e.paid_diamonds,v_original_author) IS DISTINCT FROM f.commission THEN RETURN e; END IF;
 PERFORM public.shadow_seller_lock_buyer_v1(e.reader_id);
 IF NOT EXISTS(SELECT 1 FROM public.shadow_seller_attributions_v1 a
  JOIN public.shadow_seller_stores_v1 st ON st.id=a.store_id AND st.owner_user_id=a.seller_user_id AND st.status='active'
  JOIN public.users u ON u.id=a.seller_user_id AND u.is_active IS TRUE
  WHERE a.buyer_user_id=e.reader_id AND a.story_id=e.story_id AND a.seller_user_id<>e.author_user_id
   AND a.state IN ('clicked','interested','active') AND a.clicked_at<=t.created_at AND a.expires_at>clock_timestamp()
   AND (a.state='active' OR EXISTS(SELECT 1 FROM public.shadow_seller_books_v1 b WHERE b.store_id=a.store_id AND b.story_id=a.story_id))) THEN RETURN e; END IF;
 IF e.diamond_to_usd_rate IS NULL OR e.diamond_to_usd_rate<=0 OR e.withholding_percent IS NULL OR e.withholding_percent NOT BETWEEN 0 AND 100
 OR e.author_gross_usd IS DISTINCT FROM round(v_original_author*e.diamond_to_usd_rate,6)
 OR e.withholding_amount_usd IS DISTINCT FROM round(CASE WHEN e.withholding_enabled THEN v_original_author*e.diamond_to_usd_rate*e.withholding_percent/100 ELSE 0 END,6)
 OR e.author_net_payout_usd IS NULL OR abs(e.author_net_payout_usd-(e.author_gross_usd-e.withholding_amount_usd))>0.000001 THEN RAISE EXCEPTION 'SELLER_AUTHOR_PAYOUT_FORMULA_MISMATCH'; END IF;
 SELECT * INTO STRICT q FROM public.shadow_seller_settle_commission_v1('episode',t.id::text,e.reader_id,e.story_id,e.author_user_id,e.original_diamonds,e.paid_diamonds,v_original_author,t.created_at,false,true,NULL::numeric,NULL::text);
 IF q.allocation='none' THEN RETURN e; END IF;
 IF q.allocation IS DISTINCT FROM 'seller' OR q.new_allocation IS DISTINCT FROM true OR q.native_commission IS DISTINCT FROM f.commission OR q.wallet_diamonds IS DISTINCT FROM f.commission OR q.recipient_user_id IS NULL OR q.recipient_user_id IN (e.reader_id,e.author_user_id) THEN RAISE EXCEPTION 'SELLER_ALLOCATION_MISMATCH'; END IF;
 -- Same transaction as wallet credit AND subsequent canonical earning INSERT.
 -- No committed author debit exists before this funding-source correction.
 UPDATE public.shadow_seller_commissions_v1 SET funding_source=f.funding_source,original_platform_amount=v_original_platform,
  stage_share_percent_at_sale=v_stage,author_share_percent_at_sale=e.author_share_percent
 WHERE sale_kind='episode' AND source_key=t.id::text AND original_author_amount=v_original_author
 RETURNING * INTO STRICT c;
 IF c.net_author_amount IS DISTINCT FROM f.author_net OR c.net_platform_amount IS DISTINCT FROM f.platform_net OR c.commission_amount IS DISTINCT FROM f.commission THEN RAISE EXCEPTION 'SELLER_FUNDING_JOURNAL_MISMATCH'; END IF;
 e.metadata:=coalesce(e.metadata,'{}'::jsonb)||jsonb_build_object('shadow_seller_v1',jsonb_build_object(
  'source_unlock_key',t.id::text,'commission_diamonds',f.commission,'original_author_diamonds',v_original_author,
  'original_platform_diamonds',v_original_platform,'commission_bps',1000,'policy_version',2,'funding_source',f.funding_source,
  'stage_share_percent',v_stage,'author_share_percent',e.author_share_percent));
 e.author_earned_diamonds:=f.author_net; e.platform_earned_diamonds:=f.platform_net;
 v_gross:=round(e.author_earned_diamonds*e.diamond_to_usd_rate,6);
 v_tax:=round(CASE WHEN e.withholding_enabled THEN e.author_earned_diamonds*e.diamond_to_usd_rate*e.withholding_percent/100 ELSE 0 END,6);
 e.author_gross_usd:=v_gross; e.withholding_amount_usd:=v_tax; e.author_net_payout_usd:=greatest(0,v_gross-v_tax);
 RETURN e;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_prepare_episode_earning_v1(public.author_earnings) FROM PUBLIC,anon,authenticated,service_role;
END;
$seller_install$;
COMMIT;

SELECT 'SQL 68' AS item,
 CASE WHEN current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on'
 THEN 'SKIPPED_STAGING_ONLY'
 WHEN EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('public.shadow_seller_prepare_episode_earning_v1(public.author_earnings)') AND position('shadow_seller_funding_quote_v2' IN p.prosrc)>0)
 THEN 'INSTALLED_STAGING' ELSE 'REVIEW' END AS status;
