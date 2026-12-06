-- Owner review only. Manual bank-app verification is an attestation, not a bank API.
-- No payment execution, processing transition, or completed withdrawal is exposed.
BEGIN;
ALTER TABLE public.shadow_referral_qr_review_v1
 ADD COLUMN IF NOT EXISTS reviewed_by uuid,
 ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
 ADD COLUMN IF NOT EXISTS review_note text,
 ADD COLUMN IF NOT EXISTS verified_profile_id uuid REFERENCES public.shadow_referral_reader_payment_profiles_v1(id);
ALTER TABLE public.shadow_referral_qr_review_v1 DROP CONSTRAINT IF EXISTS shadow_referral_qr_review_v1_status_check;
ALTER TABLE public.shadow_referral_qr_review_v1 ADD CONSTRAINT shadow_referral_qr_review_v1_status_check CHECK(status IN ('uploading','pending','discarded','approved','rejected'));
ALTER TABLE public.shadow_referral_qr_review_v1 DROP CONSTRAINT IF EXISTS shadow_referral_qr_review_decision_v1;
ALTER TABLE public.shadow_referral_qr_review_v1 ADD CONSTRAINT shadow_referral_qr_review_decision_v1 CHECK (
 (status IN ('approved','rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND review_note IS NOT NULL AND length(btrim(review_note)) BETWEEN 2 AND 500 AND object_key IS NOT NULL AND submitted_at IS NOT NULL AND ((status='approved')=(verified_profile_id IS NOT NULL))) OR
 (status NOT IN ('approved','rejected') AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_note IS NULL AND verified_profile_id IS NULL));
CREATE OR REPLACE FUNCTION public.shadow_referral_owner_qr_decision_v1(p_id uuid,p_actor uuid,p_action text,p_note text,p_bank_verified boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.shadow_referral_qr_review_v1%ROWTYPE; p public.shadow_referral_reader_payment_profiles_v1%ROWTYPE; u uuid; v_status text;
BEGIN
 IF p_id IS NULL OR p_actor IS NULL OR p_action IS NULL OR p_action NOT IN ('approve','reject') OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 2 AND 500 OR p_note~'[[:cntrl:]]' OR (p_action='approve' AND p_bank_verified IS DISTINCT FROM true) OR (p_action='reject' AND p_bank_verified IS DISTINCT FROM false) THEN RAISE EXCEPTION 'REFERRAL_REVIEW_INVALID'; END IF;
 PERFORM public.shadow_referral_require_enabled_v1();
 SELECT user_id INTO u FROM public.shadow_referral_qr_review_v1 WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_QR_NOT_FOUND'; END IF;
 -- Same user -> review lock order as SQL 66. Profile replacement is atomic.
 PERFORM id FROM public.users WHERE id=u FOR UPDATE;
 SELECT * INTO r FROM public.shadow_referral_qr_review_v1 WHERE id=p_id AND user_id=u FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_QR_NOT_FOUND'; END IF;
 v_status:=CASE p_action WHEN 'approve' THEN 'approved' ELSE 'rejected' END;
 IF r.status=v_status THEN
  IF r.reviewed_by IS DISTINCT FROM p_actor OR r.review_note IS DISTINCT FROM btrim(p_note) THEN RAISE EXCEPTION 'REFERRAL_REVIEW_CONFLICT'; END IF;
 ELSIF r.status='pending' THEN
  IF p_action='approve' THEN
   IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=u AND is_active AND is_email_verified) THEN RAISE EXCEPTION 'REFERRAL_ACCOUNT_NOT_ELIGIBLE'; END IF;
   p:=public.shadow_referral_save_verified_reader_profile_v1(u,r.bank_name,r.account_name,r.object_key,p_actor);
  END IF;
  UPDATE public.shadow_referral_qr_review_v1 SET status=v_status,reviewed_by=p_actor,reviewed_at=clock_timestamp(),review_note=btrim(p_note),verified_profile_id=p.id WHERE id=r.id RETURNING * INTO r;
 ELSE RAISE EXCEPTION 'REFERRAL_REVIEW_CONFLICT'; END IF;
 RETURN jsonb_build_object('id',r.id,'status',r.status,'profile_id',r.verified_profile_id,'reviewed_at',r.reviewed_at);
END; $$;
-- Internal review lookup for idempotent retry and immutable R2 validation.
CREATE OR REPLACE FUNCTION public.shadow_referral_owner_qr_inspect_v1(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.shadow_referral_qr_review_v1%ROWTYPE;
BEGIN
 PERFORM public.shadow_referral_require_enabled_v1();
 SELECT * INTO r FROM public.shadow_referral_qr_review_v1 WHERE id=p_id AND status IN ('pending','approved','rejected');
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_QR_NOT_FOUND'; END IF;
 RETURN to_jsonb(r);
END; $$;
-- Release only PENDING reservations. Processing/paid requests need independent
-- bank no-payment/payment verification and cross-program claims, not this RPC.
CREATE OR REPLACE FUNCTION public.shadow_referral_owner_reject_pending_v1(p_request uuid,p_user uuid,p_actor uuid,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.shadow_referral_withdrawal_requests_v1%ROWTYPE; u uuid;
BEGIN
 IF p_request IS NULL OR p_user IS NULL OR p_actor IS NULL OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 2 AND 500 OR p_note~'[[:cntrl:]]' THEN RAISE EXCEPTION 'REFERRAL_REVIEW_INVALID'; END IF;
 SELECT user_id INTO u FROM public.shadow_referral_withdrawal_requests_v1 WHERE id=p_request AND user_id=p_user;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_NOT_FOUND'; END IF;
 PERFORM 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=u FOR UPDATE;
 SELECT * INTO r FROM public.shadow_referral_withdrawal_requests_v1 WHERE id=p_request AND user_id=u FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_NOT_FOUND'; END IF;
 IF r.status='rejected' THEN
  IF r.handled_by IS DISTINCT FROM p_actor OR r.admin_note IS DISTINCT FROM btrim(p_note) THEN RAISE EXCEPTION 'REFERRAL_REVIEW_CONFLICT'; END IF;
 ELSIF r.status='pending' AND r.payment_reference IS NULL AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_payment_evidence_v1 WHERE request_id=r.id) THEN
  r:=public.shadow_referral_resolve_withdrawal_v1(u,p_request,'rejected',p_actor,NULL,btrim(p_note));
 ELSE RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_INVALID_TRANSITION'; END IF;
 RETURN jsonb_build_object('id',r.id,'user_id',r.user_id,'status',r.status,'diamonds',r.diamonds::text,'amount_usd',r.amount_usd::text,'resolved_at',r.resolved_at);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_owner_qr_decision_v1(uuid,uuid,text,text,boolean),public.shadow_referral_owner_qr_inspect_v1(uuid),public.shadow_referral_owner_reject_pending_v1(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_owner_qr_decision_v1(uuid,uuid,text,text,boolean),public.shadow_referral_owner_qr_inspect_v1(uuid),public.shadow_referral_owner_reject_pending_v1(uuid,uuid,uuid,text) TO service_role;
COMMIT;
