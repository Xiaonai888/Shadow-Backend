-- Separate candidate RPC: same validated input shape as Referral SQL 58.
-- Do not switch writer until report, refund/recovery and staging tests pass.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_insert_author_earnings_v1(p_rows jsonb)
RETURNS SETOF public.author_earnings LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j jsonb; e public.author_earnings%ROWTYPE; existing public.author_earnings%ROWTYPE; v_count integer; buyer uuid; seller_enabled boolean;
 allowed constant text[]:=ARRAY['author_id','author_user_id','reader_id','story_id','episode_id','unlock_transaction_id','source_type','currency','paid_diamonds','original_diamonds','discount_percent','net_paid_diamonds','author_share_percent','share_source','quest_stage_number','lifetime_boost_id','author_earned_diamonds','platform_earned_diamonds','diamond_to_usd_rate','author_gross_usd','withholding_enabled','withholding_percent','withholding_amount_usd','author_net_payout_usd','earning_status','earning_month','available_at','metadata','created_at','updated_at'];
BEGIN
 -- Retain existing Referral writer's funding/feature prerequisites.
 PERFORM public.shadow_referral_require_enabled_v1();
 PERFORM public.shadow_referral_require_funding_tracking_v1();
 IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'REFERRAL_EARNING_BATCH_INVALID'; END IF;
 v_count:=jsonb_array_length(p_rows);
 IF v_count NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'REFERRAL_EARNING_BATCH_INVALID'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_rows) x WHERE jsonb_typeof(x.value) IS DISTINCT FROM 'object') THEN RAISE EXCEPTION 'REFERRAL_EARNING_ROW_INVALID'; END IF;
 IF (SELECT count(DISTINCT (x.value->>'unlock_transaction_id')::uuid) FROM jsonb_array_elements(p_rows) x)<>v_count THEN RAISE EXCEPTION 'REFERRAL_EARNING_DUPLICATE_INPUT'; END IF;
 -- Pre-lock all canonical keys before taking buyer-wide locks in writer.
 FOR j IN SELECT value FROM jsonb_array_elements(p_rows) ORDER BY (value->>'unlock_transaction_id')::uuid LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_unlock:'||((j->>'unlock_transaction_id')::uuid)::text,0));
 END LOOP;
 -- Take shared seller policy before sorted buyer locks, as in tracking.
 SELECT enabled INTO seller_enabled FROM public.shadow_seller_policy_v1 WHERE id=1 FOR SHARE;
 IF seller_enabled IS TRUE THEN
  FOR buyer IN SELECT DISTINCT (value->>'reader_id')::uuid FROM jsonb_array_elements(p_rows) ORDER BY 1 LOOP
   PERFORM public.shadow_seller_lock_buyer_v1(buyer);
  END LOOP;
 END IF;
 FOR j IN SELECT value FROM jsonb_array_elements(p_rows) ORDER BY (value->>'unlock_transaction_id')::uuid LOOP
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(j) k WHERE NOT(k=ANY(allowed))) THEN RAISE EXCEPTION 'REFERRAL_EARNING_FIELD_INVALID'; END IF;
  e:=jsonb_populate_record(NULL::public.author_earnings,j); e.id:=gen_random_uuid();
  IF e.author_id IS NULL OR e.author_user_id IS NULL OR e.reader_id IS NULL OR e.story_id IS NULL OR e.episode_id IS NULL
   OR e.unlock_transaction_id IS NULL OR e.created_at IS NULL OR e.updated_at IS NULL OR e.available_at IS NULL
   OR e.earning_month IS NULL OR e.share_source IS NULL OR e.metadata IS NULL OR jsonb_typeof(e.metadata) IS DISTINCT FROM 'object'
   OR e.metadata ?| ARRAY['shadow_referral_v1','shadow_seller_v1']
   OR e.currency IS DISTINCT FROM 'diamond' OR e.source_type IS DISTINCT FROM 'diamond_unlock'
   OR e.paid_diamonds IS NULL OR e.paid_diamonds<=0 OR e.original_diamonds IS NULL OR e.original_diamonds<e.paid_diamonds
   OR e.net_paid_diamonds IS NULL OR e.net_paid_diamonds<0 OR e.net_paid_diamonds>e.paid_diamonds
   OR e.author_earned_diamonds IS NULL OR e.author_earned_diamonds<0 OR e.platform_earned_diamonds IS NULL OR e.platform_earned_diamonds<0
   OR abs(e.author_earned_diamonds+e.platform_earned_diamonds-e.net_paid_diamonds)>0.000001
   OR e.author_share_percent IS NULL OR e.discount_percent IS NULL OR e.withholding_enabled IS NULL
   OR e.diamond_to_usd_rate IS NULL OR e.diamond_to_usd_rate<=0 OR e.withholding_percent IS NULL
   OR e.author_gross_usd IS NULL OR e.withholding_amount_usd IS NULL OR e.author_net_payout_usd IS NULL
   OR e.earning_status IS NULL OR e.earning_status NOT IN ('pending','available') THEN RAISE EXCEPTION 'REFERRAL_EARNING_ROW_INVALID'; END IF;
  existing:=public.shadow_seller_write_episode_earning_v1(e); RETURN NEXT existing;
 END LOOP;
 RETURN;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_insert_author_earnings_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_insert_author_earnings_v1(jsonb) TO service_role;
COMMIT;
