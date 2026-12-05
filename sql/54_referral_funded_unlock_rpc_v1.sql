-- Candidate wrapper for existing commit_diamond_episode_unlock_purchase.
-- Only full verified funding, ordinary single EP, >50% original price, and
-- policy enabled at unlock create evidence. All other purchases stay legacy.
-- Cut over all callers together on staging; wrapper locks wallet before the
-- old purchase RPC, so mixing old/new concurrent calls can require retry.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_commit_funded_unlock_v1(
 p_user_id uuid,p_purchase_key text,p_story_id uuid,p_amount numeric,p_unlock_scope text,p_episodes jsonb,p_metadata jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_before numeric; v_after numeric; v_verified numeric:=0; v_remaining numeric:=0;
 v_result jsonb; v_tx public.episode_unlock_transactions%ROWTYPE; v_id uuid; v_original numeric; v_enabled boolean;
BEGIN
 PERFORM public.shadow_referral_require_funding_tracking_v1();
 IF p_user_id IS NULL OR p_amount IS NULL OR p_amount<=0 OR p_amount::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'REFERRAL_INVALID_UNLOCK'; END IF;
 INSERT INTO public.user_wallets(user_id) VALUES(p_user_id) ON CONFLICT(user_id) DO NOTHING;
 SELECT diamond_balance INTO STRICT v_before FROM public.user_wallets WHERE user_id=p_user_id FOR UPDATE;
 SELECT coalesce(verified_remaining,0) INTO v_verified FROM public.shadow_referral_paid_funding_v1 WHERE user_id=p_user_id FOR UPDATE;
 v_verified:=coalesce(v_verified,0);
 SELECT enabled INTO v_enabled FROM public.shadow_referral_policy_v1 WHERE id=1 FOR SHARE;
 v_result:=public.commit_diamond_episode_unlock_purchase(p_user_id,p_purchase_key,p_story_id,p_amount,p_unlock_scope,p_episodes,p_metadata);
 IF v_result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'REFERRAL_UNLOCK_RESULT_INVALID'; END IF;
 IF v_result->>'idempotent'='true' THEN RETURN v_result; END IF;
 SELECT diamond_balance INTO STRICT v_after FROM public.user_wallets WHERE user_id=p_user_id;
 SELECT verified_remaining INTO v_remaining FROM public.shadow_referral_paid_funding_v1 WHERE user_id=p_user_id;
 IF v_after IS DISTINCT FROM v_before-p_amount OR coalesce(v_remaining,0) IS DISTINCT FROM greatest(0,least(v_after,v_verified-p_amount)) THEN
  RAISE EXCEPTION 'REFERRAL_FUNDING_DEBIT_MISMATCH';
 END IF;
 IF v_enabled IS DISTINCT FROM true OR v_verified<p_amount OR v_verified>v_before OR p_unlock_scope IS DISTINCT FROM 'single'
 OR p_metadata->>'package_key' IS DISTINCT FROM 'single' OR jsonb_array_length(p_episodes)<>1 THEN RETURN v_result; END IF;
 IF coalesce(p_metadata->>'original_price','') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' THEN RETURN v_result; END IF;
 v_original:=(p_metadata->>'original_price')::numeric;
 IF v_original<p_amount OR p_amount*2<=v_original THEN RETURN v_result; END IF;
 IF jsonb_typeof(v_result->'transactions') IS DISTINCT FROM 'array' OR jsonb_array_length(v_result->'transactions')<>1 THEN RAISE EXCEPTION 'REFERRAL_UNLOCK_EVIDENCE_MISMATCH'; END IF;
 v_id:=(v_result->'transactions'->0->>'id')::uuid;
 SELECT * INTO STRICT v_tx FROM public.episode_unlock_transactions WHERE id=v_id;
 IF v_tx.user_id IS DISTINCT FROM p_user_id OR v_tx.story_id IS DISTINCT FROM p_story_id OR v_tx.currency IS DISTINCT FROM 'diamond'
 OR v_tx.transaction_type IS DISTINCT FROM 'unlock' OR v_tx.amount IS DISTINCT FROM p_amount OR v_tx.metadata->>'purchase_key' IS DISTINCT FROM btrim(p_purchase_key) THEN
  RAISE EXCEPTION 'REFERRAL_UNLOCK_EVIDENCE_MISMATCH'; END IF;
 INSERT INTO public.shadow_referral_paid_unlock_evidence_v1(unlock_transaction_id,user_id,purchase_key,paid_diamonds,original_diamonds)
 VALUES(v_tx.id,p_user_id,btrim(p_purchase_key),p_amount,v_original);
 RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_commit_funded_unlock_v1(uuid,text,uuid,numeric,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_commit_funded_unlock_v1(uuid,text,uuid,numeric,text,jsonb,jsonb) TO service_role;
-- No caller-supplied boolean; internal author writer verifies evidence itself.
-- This is not yet mounted; Batch 15 writer still needs the accounting cutover.
CREATE OR REPLACE FUNCTION public.shadow_referral_write_proven_earning_v1(p_earning public.author_earnings)
RETURNS public.author_earnings LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_verified boolean;
BEGIN
 SELECT EXISTS(SELECT 1 FROM public.shadow_referral_paid_unlock_evidence_v1 f
 WHERE f.unlock_transaction_id=p_earning.unlock_transaction_id AND f.user_id=p_earning.reader_id
 AND f.paid_diamonds=p_earning.paid_diamonds AND f.original_diamonds=p_earning.original_diamonds) INTO v_verified;
 RETURN public.shadow_referral_write_episode_earning_v1(p_earning,v_verified);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_write_proven_earning_v1(public.author_earnings) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
