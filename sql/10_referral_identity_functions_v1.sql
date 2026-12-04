-- Internal routines only. Do not grant to API roles. Future authenticated adapter
-- must validate canonical user existence, account eligibility and explicit consent.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_require_enabled_v1()
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_enabled boolean;
BEGIN
  SELECT enabled INTO v_enabled FROM public.shadow_referral_policy_v1 WHERE id=1 FOR SHARE;
  IF v_enabled IS DISTINCT FROM true THEN RAISE EXCEPTION 'REFERRAL_DISABLED'; END IF;
END; $$;
CREATE OR REPLACE FUNCTION public.shadow_referral_ensure_code_v1(p_user uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_code text;
BEGIN
  PERFORM public.shadow_referral_require_enabled_v1();
  IF p_user IS NULL THEN RAISE EXCEPTION 'REFERRAL_USER_REQUIRED'; END IF;
  INSERT INTO public.shadow_referral_codes_v1(user_id,code)
  VALUES(p_user, upper(replace(gen_random_uuid()::text,'-','')))
  ON CONFLICT(user_id) DO NOTHING;
  SELECT code INTO STRICT v_code FROM public.shadow_referral_codes_v1 WHERE user_id=p_user;
  RETURN v_code;
END; $$;
CREATE OR REPLACE FUNCTION public.shadow_referral_bind_v1(p_reader uuid,p_code text)
RETURNS public.shadow_referral_links_v1 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_referrer uuid; v_now timestamptz; v_link public.shadow_referral_links_v1%ROWTYPE;
BEGIN
  PERFORM public.shadow_referral_require_enabled_v1();
  IF p_reader IS NULL OR p_code IS NULL THEN RAISE EXCEPTION 'REFERRAL_INPUT_REQUIRED'; END IF;
  SELECT user_id INTO v_referrer FROM public.shadow_referral_codes_v1 WHERE code=upper(btrim(p_code));
  IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_CODE_INVALID'; END IF;
  IF p_reader=v_referrer THEN RAISE EXCEPTION 'REFERRAL_SELF_BIND'; END IF;
  v_now:=clock_timestamp();
  INSERT INTO public.shadow_referral_links_v1(reader_id,referrer_id,linked_at,expires_at)
  VALUES(p_reader,v_referrer,v_now,((v_now AT TIME ZONE 'UTC')+interval '1 year') AT TIME ZONE 'UTC')
  ON CONFLICT(reader_id) DO NOTHING RETURNING * INTO v_link;
  IF NOT FOUND THEN
    SELECT * INTO STRICT v_link FROM public.shadow_referral_links_v1 WHERE reader_id=p_reader;
    IF v_link.referrer_id<>v_referrer OR v_link.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'REFERRAL_ALREADY_BOUND'; END IF;
  END IF;
  RETURN v_link;
END; $$;
CREATE OR REPLACE FUNCTION public.shadow_referral_active_referrer_v1(p_reader uuid,p_at timestamptz)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT referrer_id FROM public.shadow_referral_links_v1 WHERE reader_id=p_reader AND linked_at<=p_at AND p_at<expires_at;
$$;
REVOKE ALL ON FUNCTION public.shadow_referral_require_enabled_v1(), public.shadow_referral_ensure_code_v1(uuid), public.shadow_referral_bind_v1(uuid,text), public.shadow_referral_active_referrer_v1(uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
