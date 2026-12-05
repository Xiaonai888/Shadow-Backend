-- Internal candidate adapter for the verified canonical author_earnings row.
-- NOT mounted and NO trigger installed. The actual author earning writer must
-- call it in the SAME transaction as the canonical unlock and insert the result.
-- p_source_verified means the trusted server has verified paid funding, original
-- price, distinct episode, no excluded promotion, and source authenticity.
-- Existing wallet is pooled; do not claim this verification exists yet.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_prepare_author_earning_v1(p_earning public.author_earnings,p_source_verified boolean)
RETURNS public.author_earnings LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE e public.author_earnings%ROWTYPE := p_earning;
 t public.episode_unlock_transactions%ROWTYPE;
 v_commission numeric; v_gross numeric; v_withholding numeric;
BEGIN
 IF e.currency IS DISTINCT FROM 'diamond' OR e.source_type IS DISTINCT FROM 'diamond_unlock' OR e.earning_status NOT IN ('pending','available')
 OR p_source_verified IS DISTINCT FROM true OR e.unlock_transaction_id IS NULL THEN RETURN e; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND enabled) THEN RETURN e; END IF;
 IF e.metadata ? 'shadow_referral_v1' THEN RAISE EXCEPTION 'REFERRAL_ALREADY_ADJUSTED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_unlock:'||e.unlock_transaction_id::text,0));
 IF EXISTS(SELECT 1 FROM public.author_earnings WHERE unlock_transaction_id=e.unlock_transaction_id) THEN RAISE EXCEPTION 'REFERRAL_EARNING_ALREADY_EXISTS'; END IF;
 SELECT * INTO t FROM public.episode_unlock_transactions WHERE id=e.unlock_transaction_id;
 IF NOT FOUND OR t.transaction_type IS DISTINCT FROM 'unlock' OR t.currency IS DISTINCT FROM 'diamond'
 OR t.user_id IS DISTINCT FROM e.reader_id OR t.episode_id IS DISTINCT FROM e.episode_id OR t.story_id IS DISTINCT FROM e.story_id
 OR t.author_id IS DISTINCT FROM e.author_id OR t.amount IS DISTINCT FROM e.paid_diamonds THEN RAISE EXCEPTION 'REFERRAL_CANONICAL_UNLOCK_MISMATCH'; END IF;
 IF e.original_diamonds IS NULL OR e.original_diamonds<=0 OR e.paid_diamonds IS NULL OR e.paid_diamonds<=0 OR e.paid_diamonds*2<=e.original_diamonds THEN RETURN e; END IF;
 IF public.shadow_referral_active_referrer_v1(e.reader_id,t.created_at) IS NULL THEN RETURN e; END IF;
 -- Some author tiers may receive under 10% of gross: fail closed rather than overdraw.
 -- This is a launch-policy question, not a change to the legacy tier rules.
 IF e.author_earned_diamonds<e.paid_diamonds*0.10 THEN RAISE EXCEPTION 'REFERRAL_AUTHOR_ALLOCATION_TOO_LOW'; END IF;
 IF e.diamond_to_usd_rate IS NULL OR e.diamond_to_usd_rate<=0 OR e.withholding_percent IS NULL OR e.withholding_percent NOT BETWEEN 0 AND 100
 OR e.author_gross_usd IS DISTINCT FROM round(e.author_earned_diamonds*e.diamond_to_usd_rate,6)
 OR e.withholding_amount_usd IS DISTINCT FROM round(CASE WHEN e.withholding_enabled THEN e.author_earned_diamonds*e.diamond_to_usd_rate*e.withholding_percent/100 ELSE 0 END,6)
 OR abs(e.author_net_payout_usd-(e.author_gross_usd-e.withholding_amount_usd))>0.000001
 THEN RAISE EXCEPTION 'REFERRAL_AUTHOR_PAYOUT_FORMULA_MISMATCH'; END IF;
 v_commission:=public.shadow_referral_record_commission_v1(t.id::text,e.reader_id,e.author_id,e.original_diamonds,e.paid_diamonds,e.author_earned_diamonds,t.created_at,true);
 IF v_commission=0 THEN RETURN e; END IF;
 v_gross:=round((e.author_earned_diamonds-v_commission)*e.diamond_to_usd_rate,6);
 v_withholding:=round(CASE WHEN e.withholding_enabled THEN (e.author_earned_diamonds-v_commission)*e.diamond_to_usd_rate*e.withholding_percent/100 ELSE 0 END,6);
 e.metadata:=coalesce(e.metadata,'{}'::jsonb)||jsonb_build_object('shadow_referral_v1',jsonb_build_object('source_unlock_key',t.id::text,'commission_diamonds',v_commission,'original_author_diamonds',e.author_earned_diamonds,'commission_bps',1000));
 e.author_earned_diamonds:=e.author_earned_diamonds-v_commission;
 e.author_gross_usd:=v_gross;
 e.withholding_amount_usd:=v_withholding;
 e.author_net_payout_usd:=greatest(0,v_gross-v_withholding);
 -- Keep original author tier percentage and platform allocation; existing
 -- aggregate reconciliation must explicitly subtract referral allocation.
 RETURN e;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_prepare_author_earning_v1(public.author_earnings,boolean) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
