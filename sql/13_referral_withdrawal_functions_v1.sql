-- Internal only. A trusted adapter must authenticate the owner/admin and fetch
-- the canonical conversion rate and verified bank profile. No auto request.
-- Lock order: wallet before request. External bank payment is NOT executed here.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_request_withdrawal_v1(
 p_user uuid,p_request_key text,p_diamonds numeric,p_usd_per_diamond numeric,p_profile jsonb)
RETURNS public.shadow_referral_withdrawal_requests_v1 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE w public.shadow_referral_wallets_v1%ROWTYPE; r public.shadow_referral_withdrawal_requests_v1%ROWTYPE; v_amount numeric; v_min numeric; v_enabled boolean;
BEGIN
 IF p_user IS NULL OR p_request_key IS NULL OR length(p_request_key) NOT BETWEEN 1 AND 250
 OR p_diamonds IS NULL OR p_usd_per_diamond IS NULL
 OR p_diamonds::text IN ('NaN','Infinity','-Infinity') OR p_usd_per_diamond::text IN ('NaN','Infinity','-Infinity')
 OR p_diamonds<=0 OR p_usd_per_diamond<=0 OR p_diamonds<>round(p_diamonds,8) OR p_usd_per_diamond<>round(p_usd_per_diamond,12)
 OR p_profile IS NULL OR jsonb_typeof(p_profile)<>'object' OR p_profile='{}'::jsonb
 THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_INVALID'; END IF;
 SELECT enabled,min_withdrawal_usd INTO v_enabled,v_min FROM public.shadow_referral_policy_v1 WHERE id=1 FOR SHARE;
 SELECT * INTO w FROM public.shadow_referral_wallets_v1 WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_INSUFFICIENT_AVAILABLE_BALANCE'; END IF;
 SELECT * INTO r FROM public.shadow_referral_withdrawal_requests_v1 WHERE user_id=p_user AND request_key=p_request_key;
 IF FOUND THEN
   IF r.diamonds<>p_diamonds OR r.usd_per_diamond<>p_usd_per_diamond OR r.payment_profile_snapshot<>p_profile THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_REPLAY_MISMATCH'; END IF;
   RETURN r;
 END IF;
 IF v_enabled IS DISTINCT FROM true THEN RAISE EXCEPTION 'REFERRAL_DISABLED'; END IF;
 v_amount:=p_diamonds*p_usd_per_diamond;
 IF v_amount<v_min THEN RAISE EXCEPTION 'REFERRAL_MINIMUM_WITHDRAWAL_10_USD'; END IF;
 -- Reject non-cent amounts rather than silently rounding away earned value.
 IF v_amount<>round(v_amount,2) THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_EXACT_CENTS_REQUIRED'; END IF;
 IF p_diamonds>w.balance_diamonds-w.reserved_diamonds THEN RAISE EXCEPTION 'REFERRAL_INSUFFICIENT_AVAILABLE_BALANCE'; END IF;
 IF EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_requests_v1 WHERE user_id=p_user AND status IN ('pending','processing')) THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_ALREADY_OPEN'; END IF;
 INSERT INTO public.shadow_referral_withdrawal_requests_v1(user_id,request_key,diamonds,usd_per_diamond,amount_usd,payment_profile_snapshot)
 VALUES(p_user,p_request_key,p_diamonds,p_usd_per_diamond,v_amount,p_profile) RETURNING * INTO r;
 PERFORM public.shadow_referral_apply_ledger_v1(p_user,'withdrawal_reserve',r.id::text,0,r.diamonds);
 RETURN r;
END; $$;
CREATE OR REPLACE FUNCTION public.shadow_referral_resolve_withdrawal_v1(
 p_user uuid,p_request uuid,p_target text,p_actor uuid,p_payment_reference text DEFAULT NULL,p_note text DEFAULT NULL)
RETURNS public.shadow_referral_withdrawal_requests_v1 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r public.shadow_referral_withdrawal_requests_v1%ROWTYPE; v_reference text;
BEGIN
 -- Authorization is an explicit prerequisite of the future trusted adapter:
 -- owner can cancel pending; admin alone can process, reject or complete.
 IF p_user IS NULL OR p_request IS NULL OR p_actor IS NULL OR p_target IS NULL
 OR p_target NOT IN ('processing','completed','rejected','cancelled') THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_INVALID_ACTION'; END IF;
 IF p_target='cancelled' AND p_actor<>p_user THEN RAISE EXCEPTION 'REFERRAL_CANCEL_OWNER_REQUIRED'; END IF;
 v_reference:=nullif(btrim(p_payment_reference),'');
 IF p_target='completed' AND (v_reference IS NULL OR length(v_reference)>250) THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_REFERENCE_REQUIRED'; END IF;
 IF p_target<>'completed' AND v_reference IS NOT NULL THEN RAISE EXCEPTION 'REFERRAL_UNEXPECTED_PAYMENT_REFERENCE'; END IF;
 PERFORM 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WALLET_NOT_FOUND'; END IF;
 SELECT * INTO r FROM public.shadow_referral_withdrawal_requests_v1 WHERE id=p_request AND user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_NOT_FOUND'; END IF;
 IF r.status=p_target THEN
   IF p_target='completed' AND r.payment_reference IS DISTINCT FROM v_reference THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_REPLAY_MISMATCH'; END IF;
   RETURN r;
 END IF;
 IF (p_target='processing' AND r.status<>'pending')
 OR (p_target='completed' AND r.status<>'processing')
 OR (p_target='cancelled' AND r.status<>'pending')
 OR (p_target='rejected' AND r.status NOT IN ('pending','processing')) THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_INVALID_TRANSITION'; END IF;
 IF p_target='completed' THEN
   -- Only after external payment is independently verified. Unique reference
   -- and ledger key prevent duplicate settlement, not duplicate bank transfers.
   PERFORM public.shadow_referral_apply_ledger_v1(p_user,'withdrawal_paid',r.id::text,-r.diamonds,-r.diamonds);
 ELSIF p_target IN ('rejected','cancelled') THEN
   -- Reject processing only after verifying no payment was sent.
   PERFORM public.shadow_referral_apply_ledger_v1(p_user,'withdrawal_release',r.id::text,0,-r.diamonds);
 END IF;
 UPDATE public.shadow_referral_withdrawal_requests_v1 SET status=p_target,handled_by=p_actor,
   payment_reference=v_reference,admin_note=p_note,updated_at=clock_timestamp(),
   resolved_at=CASE WHEN p_target='processing' THEN NULL ELSE clock_timestamp() END
 WHERE id=p_request RETURNING * INTO r;
 RETURN r;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_request_withdrawal_v1(uuid,text,numeric,numeric,jsonb),public.shadow_referral_resolve_withdrawal_v1(uuid,uuid,text,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
