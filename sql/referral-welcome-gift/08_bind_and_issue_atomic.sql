-- Install only. No existing routes/functions replaced; no mail sent by installation.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_bind_welcome_gift_v1(p_user uuid,p_code text,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE v_bind jsonb; v_issue jsonb; v_gift public.shadow_referral_welcome_gifts_v1%ROWTYPE;
BEGIN
  -- Preserve every existing eligibility/consent/risk rule. Both operations commit or roll back together.
  v_bind := public.shadow_referral_identity_server_v1(p_user,'bind',p_code,p_consent);
  IF (v_bind->>'everBound') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'REFERRAL_WELCOME_GIFT_BIND_INVALID'; END IF;
  v_issue := public.shadow_referral_welcome_gift_issue_v1(p_user,1);
  IF (v_issue->>'ok') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'REFERRAL_WELCOME_GIFT_ISSUE_FAILED'; END IF;
  SELECT * INTO STRICT v_gift FROM public.shadow_referral_welcome_gifts_v1 WHERE user_id=p_user;
  IF NOT EXISTS (SELECT 1 FROM public.reader_mails m WHERE m.id=v_gift.mail_id AND m.user_id=p_user
    AND m.reference_id='referral_welcome_gift_v1' AND m.claimed_at IS NOT DISTINCT FROM v_gift.claimed_at
    AND (v_gift.claimed_at IS NOT NULL OR m.deleted_at IS NULL)) THEN
    RAISE EXCEPTION 'REFERRAL_WELCOME_GIFT_STATE_MISMATCH';
  END IF;
  RETURN v_bind || jsonb_build_object('welcomeGift',jsonb_build_object('mailId',v_gift.mail_id,
    'coins',20000,'vouchers',100,'claimed',v_gift.claimed_at IS NOT NULL));
END $$;
REVOKE ALL ON FUNCTION public.shadow_referral_bind_welcome_gift_v1(uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_bind_welcome_gift_v1(uuid,text,boolean) TO service_role;
COMMIT;
