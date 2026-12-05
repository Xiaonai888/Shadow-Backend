-- New entry points for future trusted transaction adapter. No client grants.
-- Request uses verified reader profile, not user-submitted JSON. Server supplies
-- canonical conversion rate and confirms eligibility/risk; never trust HTTP inputs.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_request_verified_withdrawal_v1(
 p_user uuid,p_request_key text,p_diamonds numeric,p_usd_per_diamond numeric)
RETURNS public.shadow_referral_withdrawal_requests_v1
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r public.shadow_referral_withdrawal_requests_v1%ROWTYPE; p public.shadow_referral_reader_payment_profiles_v1%ROWTYPE;
BEGIN
 IF p_user IS NULL OR p_request_key IS NULL OR p_diamonds IS NULL OR p_diamonds<=0 OR p_diamonds::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_INVALID'; END IF;
 -- Same lock order as canonical withdrawal routine: policy, then wallet.
 PERFORM 1 FROM public.shadow_referral_policy_v1 WHERE id=1 FOR SHARE;
 PERFORM 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_INSUFFICIENT_AVAILABLE_BALANCE'; END IF;
 SELECT * INTO r FROM public.shadow_referral_withdrawal_requests_v1 WHERE user_id=p_user AND request_key=p_request_key;
 IF FOUND THEN
  IF r.diamonds<>p_diamonds THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_REPLAY_MISMATCH'; END IF;
  RETURN r;
 END IF;
 PERFORM public.shadow_referral_require_enabled_v1();
 SELECT * INTO p FROM public.shadow_referral_reader_payment_profiles_v1 WHERE user_id=p_user AND retired_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_PROFILE_REQUIRED'; END IF;
 RETURN public.shadow_referral_request_withdrawal_v1(p_user,p_request_key,p_diamonds,p_usd_per_diamond,
 jsonb_build_object('profile_id',p.id,'method_type','bank_qr','bank_name',p.bank_name,'account_name',p.account_name,'qr_object_key',p.qr_object_key,'verified_at',p.verified_at));
END; $$;

-- Only after independent shared bank proof verification and Owner passkey check.
-- p_proof_id is the trusted verified proof identifier, not a raw HTTP assertion.
-- Evidence insert and reserved-balance settlement are in one transaction.
CREATE OR REPLACE FUNCTION public.shadow_referral_confirm_verified_payment_v1(
 p_user uuid,p_request uuid,p_actor uuid,p_proof_id uuid,p_reference text,p_amount_usd numeric,p_note text DEFAULT NULL)
RETURNS public.shadow_referral_withdrawal_requests_v1
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r public.shadow_referral_withdrawal_requests_v1%ROWTYPE; e public.shadow_referral_withdrawal_payment_evidence_v1%ROWTYPE; v_profile uuid; v_ref text:=btrim(p_reference);
BEGIN
 IF p_user IS NULL OR p_request IS NULL OR p_actor IS NULL OR p_proof_id IS NULL OR v_ref IS NULL OR length(v_ref) NOT BETWEEN 4 AND 120
 OR p_amount_usd IS NULL OR p_amount_usd::text IN ('NaN','Infinity','-Infinity') OR p_amount_usd<10 OR p_amount_usd<>round(p_amount_usd,2)
 OR (p_note IS NOT NULL AND length(p_note)>1000) THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_PROOF_INVALID'; END IF;
 PERFORM 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WALLET_NOT_FOUND'; END IF;
 SELECT * INTO r FROM public.shadow_referral_withdrawal_requests_v1 WHERE id=p_request AND user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_NOT_FOUND'; END IF;
 IF r.amount_usd<>p_amount_usd THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_AMOUNT_MISMATCH'; END IF;
 IF r.status NOT IN ('processing','completed') THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_INVALID_TRANSITION'; END IF;
 -- Validate snapshot against original, immutable QR version (retired is allowed).
 SELECT p.id INTO v_profile FROM public.shadow_referral_reader_payment_profiles_v1 p
 WHERE p.id::text=r.payment_profile_snapshot->>'profile_id' AND p.user_id=p_user
 AND p.qr_object_key=r.payment_profile_snapshot->>'qr_object_key'
 AND p.bank_name=r.payment_profile_snapshot->>'bank_name' AND p.account_name=r.payment_profile_snapshot->>'account_name';
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_PROFILE_MISMATCH'; END IF;
 SELECT * INTO e FROM public.shadow_referral_withdrawal_payment_evidence_v1 WHERE request_id=p_request;
 IF r.status='completed' THEN
  IF NOT FOUND OR e.proof_id<>p_proof_id OR e.payment_reference<>v_ref OR e.amount_usd<>p_amount_usd OR e.profile_id<>v_profile OR r.payment_reference IS DISTINCT FROM v_ref THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_REPLAY_MISMATCH'; END IF;
  RETURN r;
 END IF;
 IF FOUND THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_EVIDENCE_CONFLICT'; END IF;
 INSERT INTO public.shadow_referral_withdrawal_payment_evidence_v1(request_id,proof_id,payment_reference,amount_usd,profile_id,verified_by)
 VALUES(p_request,p_proof_id,v_ref,p_amount_usd,v_profile,p_actor);
 RETURN public.shadow_referral_resolve_withdrawal_v1(p_user,p_request,'completed',p_actor,v_ref,p_note);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_request_verified_withdrawal_v1(uuid,text,numeric,numeric),public.shadow_referral_confirm_verified_payment_v1(uuid,uuid,uuid,uuid,text,numeric,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
