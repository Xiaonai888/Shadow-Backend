-- Internal only. Call after shared QR uploader and ownership verification.
-- A profile is not verified by merely supplying a QR key; trusted adapter is mandatory.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_save_verified_reader_profile_v1(
 p_user uuid,p_bank text,p_account text,p_qr_key text,p_verifier uuid)
RETURNS public.shadow_referral_reader_payment_profiles_v1
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r public.shadow_referral_reader_payment_profiles_v1%ROWTYPE;
BEGIN
 IF p_user IS NULL OR p_verifier IS NULL OR p_bank IS NULL OR p_account IS NULL OR p_qr_key IS NULL
 OR length(btrim(p_bank)) NOT BETWEEN 1 AND 120 OR length(btrim(p_account)) NOT BETWEEN 2 AND 150
 OR length(p_qr_key) NOT BETWEEN 4 AND 500 OR p_qr_key ~ '(^/|://|[[:cntrl:]]|[?]|#|\.\.)' THEN
  RAISE EXCEPTION 'REFERRAL_PAYMENT_PROFILE_INVALID';
 END IF;
 PERFORM public.shadow_referral_require_enabled_v1();
 -- Serialize profile replacement for this user. Existing requests retain their snapshot.
 PERFORM 1 FROM public.users WHERE id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_USER_NOT_FOUND'; END IF;
 SELECT * INTO r FROM public.shadow_referral_reader_payment_profiles_v1 WHERE qr_object_key=p_qr_key;
 IF FOUND THEN
  IF r.user_id<>p_user OR r.bank_name<>btrim(p_bank) OR r.account_name<>btrim(p_account) OR r.retired_at IS NOT NULL THEN
   RAISE EXCEPTION 'REFERRAL_PROFILE_REPLAY_MISMATCH';
  END IF;
  RETURN r;
 END IF;
 UPDATE public.shadow_referral_reader_payment_profiles_v1 SET retired_at=clock_timestamp()
 WHERE user_id=p_user AND retired_at IS NULL;
 INSERT INTO public.shadow_referral_reader_payment_profiles_v1(user_id,bank_name,account_name,qr_object_key,verified_by)
 VALUES(p_user,btrim(p_bank),btrim(p_account),p_qr_key,p_verifier) RETURNING * INTO r;
 RETURN r;
END; $$;
CREATE OR REPLACE FUNCTION public.shadow_referral_reader_payment_profile_v1(p_user uuid)
RETURNS TABLE(id uuid,bank_name text,account_name text,verified_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT p.id,p.bank_name,p.account_name,p.verified_at FROM public.shadow_referral_reader_payment_profiles_v1 p
 WHERE p.user_id=p_user AND p.retired_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public.shadow_referral_save_verified_reader_profile_v1(uuid,text,text,text,uuid),public.shadow_referral_reader_payment_profile_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
