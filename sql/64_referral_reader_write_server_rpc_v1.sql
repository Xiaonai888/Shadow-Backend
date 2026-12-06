-- Trusted server-only reader writes. No policy or feature flag is changed.
-- Existing and new readers are treated alike; verified active accounts only.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_identity_server_v1(
 p_user uuid,p_action text,p_code text DEFAULT NULL,p_consent boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_referrer uuid; v_link public.shadow_referral_links_v1%ROWTYPE; v_code text;
BEGIN
 PERFORM public.shadow_referral_require_enabled_v1();
 IF p_user IS NULL OR p_action IS NULL OR p_action NOT IN ('code','bind') THEN RAISE EXCEPTION 'REFERRAL_INVALID_ACTION'; END IF;
 IF p_action='bind' THEN
  IF p_consent IS DISTINCT FROM true THEN RAISE EXCEPTION 'REFERRAL_EXPLICIT_CONSENT_REQUIRED'; END IF;
  IF p_code IS NULL OR upper(btrim(p_code)) !~ '^[A-Z0-9]{8,32}$' THEN RAISE EXCEPTION 'REFERRAL_CODE_INVALID'; END IF;
  SELECT user_id INTO v_referrer FROM public.shadow_referral_codes_v1 WHERE code=upper(btrim(p_code));
  IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_CODE_INVALID'; END IF;
  IF v_referrer=p_user THEN RAISE EXCEPTION 'REFERRAL_SELF_BIND'; END IF;
 END IF;
 -- Ordered locks serialize reciprocal attempts and account changes.
 PERFORM id FROM public.users WHERE id=p_user OR id=v_referrer ORDER BY id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user AND is_active AND is_email_verified) THEN RAISE EXCEPTION 'REFERRAL_ACCOUNT_NOT_ELIGIBLE'; END IF;
 IF p_action='code' THEN
  v_code:=public.shadow_referral_ensure_code_v1(p_user);
  RETURN jsonb_build_object('code',v_code);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=v_referrer AND is_active AND is_email_verified) THEN RAISE EXCEPTION 'REFERRAL_CODE_INVALID'; END IF;
 -- No reciprocal binding; no change to an existing lifetime binding.
 IF EXISTS(SELECT 1 FROM public.shadow_referral_links_v1 WHERE reader_id=v_referrer AND referrer_id=p_user) THEN RAISE EXCEPTION 'REFERRAL_BINDING_NOT_ELIGIBLE'; END IF;
 v_link:=public.shadow_referral_bind_v1(p_user,p_code);
 RETURN jsonb_build_object('linkedAt',v_link.linked_at,'expiresAt',v_link.expires_at,'everBound',true);
END; $$;

CREATE OR REPLACE FUNCTION public.shadow_referral_reader_payment_server_v1(
 p_user uuid,p_action text,p_request_key uuid DEFAULT NULL,p_diamonds numeric DEFAULT NULL,p_request uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_rate numeric; v_profile jsonb; r public.shadow_referral_withdrawal_requests_v1%ROWTYPE;
BEGIN
 IF p_user IS NULL OR p_action IS NULL OR p_action NOT IN ('terms','request','cancel') THEN RAISE EXCEPTION 'REFERRAL_INVALID_ACTION'; END IF;
 -- Cancel pending reservations even if policy is paused. No admin transitions.
 IF p_action='cancel' THEN
  IF p_request IS NULL THEN RAISE EXCEPTION 'REFERRAL_INVALID_ACTION'; END IF;
  r:=public.shadow_referral_resolve_withdrawal_v1(p_user,p_request,'cancelled',p_user,NULL,NULL);
 ELSE
  PERFORM public.shadow_referral_require_enabled_v1();
  PERFORM id FROM public.users WHERE id=p_user AND is_active AND is_email_verified FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_ACCOUNT_NOT_ELIGIBLE'; END IF;
  SELECT diamond_to_usd_rate INTO v_rate FROM public.author_revenue_settings WHERE id=1 FOR SHARE;
  IF v_rate IS NULL OR v_rate::text IN ('NaN','Infinity','-Infinity') OR v_rate<=0 OR v_rate<>round(v_rate,12) OR v_rate>=1000000000000 THEN RAISE EXCEPTION 'REFERRAL_INVALID_CONVERSION_RATE'; END IF;
  IF p_action='terms' THEN
   SELECT to_jsonb(p) INTO v_profile FROM public.shadow_referral_reader_payment_profile_v1(p_user) p;
   RETURN jsonb_build_object('verified',v_profile IS NOT NULL,'usdPerDiamond',v_rate::text,'paymentLabel',CASE WHEN v_profile IS NULL THEN NULL ELSE (v_profile->>'bank_name')||' · '||(v_profile->>'account_name') END,'profile',v_profile);
  END IF;
  IF p_request_key IS NULL OR p_diamonds IS NULL OR p_diamonds::text IN ('NaN','Infinity','-Infinity') OR p_diamonds<=0 OR p_diamonds>=10000000000000000 OR p_diamonds<>round(p_diamonds,8) THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_INVALID'; END IF;
  -- Canonical routine locks wallet, handles replay and verified profile;
  -- reserve trigger rejects outstanding recovery. No raw profile/rate input.
  r:=public.shadow_referral_request_verified_withdrawal_v1(p_user,p_request_key::text,p_diamonds,v_rate);
 END IF;
 RETURN jsonb_build_object('id',r.id,'diamonds',r.diamonds::text,'amount_usd',r.amount_usd::text,'status',r.status,'requested_at',r.requested_at,'resolved_at',r.resolved_at);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_identity_server_v1(uuid,text,text,boolean),public.shadow_referral_reader_payment_server_v1(uuid,text,uuid,numeric,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_identity_server_v1(uuid,text,text,boolean),public.shadow_referral_reader_payment_server_v1(uuid,text,uuid,numeric,uuid) TO service_role;
COMMIT;
