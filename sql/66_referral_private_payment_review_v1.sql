-- Stage private reader QR images for review. This does NOT verify a bank
-- account, promote a payment profile, reserve funds, or settle a withdrawal.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_qr_review_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 bank_name text NOT NULL CHECK(length(btrim(bank_name)) BETWEEN 1 AND 120),
 account_name text NOT NULL CHECK(length(btrim(account_name)) BETWEEN 2 AND 150),
 mime text NOT NULL CHECK(mime IN ('image/png','image/jpeg','image/webp')),
 bytes integer NOT NULL CHECK(bytes BETWEEN 100 AND 2097152),
 status text NOT NULL DEFAULT 'uploading' CHECK(status IN ('uploading','pending','discarded')),
 object_key text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 submitted_at timestamptz,
 CHECK(status<>'pending' OR (object_key IS NOT NULL AND submitted_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS shadow_referral_qr_review_open_v1 ON public.shadow_referral_qr_review_v1(user_id) WHERE status IN ('uploading','pending');
CREATE INDEX IF NOT EXISTS shadow_referral_qr_review_queue_v1 ON public.shadow_referral_qr_review_v1(submitted_at,id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS shadow_referral_qr_review_user_created_v1 ON public.shadow_referral_qr_review_v1(user_id,created_at DESC);
ALTER TABLE public.shadow_referral_qr_review_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_qr_review_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_referral_qr_review_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.shadow_referral_qr_review_server_v1(
 p_action text,p_user uuid DEFAULT NULL,p_id uuid DEFAULT NULL,p_bank text DEFAULT NULL,
 p_account text DEFAULT NULL,p_mime text DEFAULT NULL,p_bytes integer DEFAULT NULL,
 p_key text DEFAULT NULL,p_page integer DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.shadow_referral_qr_review_v1%ROWTYPE; v_result jsonb; v_ext text;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('init','upload','submit','mine','discard','admin_list','admin_detail') THEN RAISE EXCEPTION 'REFERRAL_INVALID_ACTION'; END IF;
 PERFORM public.shadow_referral_require_enabled_v1();
 IF p_action IN ('admin_list','admin_detail') THEN
  -- Owner-only authorization is enforced by the trusted HTTP mount.
  IF p_action='admin_list' THEN
   IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000000 THEN RAISE EXCEPTION 'REFERRAL_INVALID_PAGE'; END IF;
   SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.submitted_at,q.id),'[]'::jsonb) INTO v_result
   FROM (SELECT id,user_id,bank_name,account_name,status,submitted_at FROM public.shadow_referral_qr_review_v1 WHERE status='pending' ORDER BY submitted_at,id LIMIT 10 OFFSET (p_page-1)*10) q;
   RETURN v_result;
  END IF;
  SELECT * INTO r FROM public.shadow_referral_qr_review_v1 WHERE id=p_id AND status='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_QR_NOT_FOUND'; END IF;
  RETURN to_jsonb(r);
 END IF;
 IF p_user IS NULL THEN RAISE EXCEPTION 'REFERRAL_ACCOUNT_NOT_ELIGIBLE'; END IF;
 -- Serialize all draft state changes for the reader. No wallet operations.
 PERFORM id FROM public.users WHERE id=p_user AND is_active AND is_email_verified FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_ACCOUNT_NOT_ELIGIBLE'; END IF;
 SELECT * INTO r FROM public.shadow_referral_qr_review_v1 WHERE user_id=p_user AND status IN ('uploading','pending') FOR UPDATE;
 IF p_action='mine' THEN
  IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
  RETURN to_jsonb(r)-'object_key';
 END IF;
 IF p_action='init' THEN
  IF p_bank IS NULL OR p_account IS NULL OR length(btrim(p_bank)) NOT BETWEEN 1 AND 120 OR length(btrim(p_account)) NOT BETWEEN 2 AND 150 OR p_bank~'[[:cntrl:]]' OR p_account~'[[:cntrl:]]' OR p_mime IS NULL OR p_mime NOT IN ('image/png','image/jpeg','image/webp') OR p_bytes IS NULL OR p_bytes NOT BETWEEN 100 AND 2097152 THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_PROFILE_INVALID'; END IF;
  IF r.id IS NOT NULL AND r.status='uploading' AND r.created_at<clock_timestamp()-interval '15 minutes' THEN
   UPDATE public.shadow_referral_qr_review_v1 SET status='discarded' WHERE id=r.id;
   r.id:=NULL;
  END IF;
  IF r.id IS NOT NULL THEN
   IF r.status<>'uploading' OR r.bank_name<>btrim(p_bank) OR r.account_name<>btrim(p_account) OR r.mime<>p_mime OR r.bytes<>p_bytes THEN RAISE EXCEPTION 'REFERRAL_QR_REVIEW_ALREADY_OPEN'; END IF;
   RETURN to_jsonb(r)-'object_key';
  END IF;
  -- Limit abandoned/repeated uploads as well as active drafts.
  IF (SELECT count(*) FROM public.shadow_referral_qr_review_v1 WHERE user_id=p_user AND created_at>=clock_timestamp()-interval '1 day')>=5 THEN RAISE EXCEPTION 'REFERRAL_QR_DAILY_LIMIT'; END IF;
  INSERT INTO public.shadow_referral_qr_review_v1(user_id,bank_name,account_name,mime,bytes) VALUES(p_user,btrim(p_bank),btrim(p_account),p_mime,p_bytes) RETURNING * INTO r;
  RETURN to_jsonb(r)-'object_key';
 END IF;
 IF r.id IS NULL OR p_id IS DISTINCT FROM r.id THEN RAISE EXCEPTION 'REFERRAL_QR_NOT_FOUND'; END IF;
 IF p_action='discard' THEN
  UPDATE public.shadow_referral_qr_review_v1 SET status='discarded' WHERE id=r.id RETURNING * INTO r;
  RETURN to_jsonb(r)-'object_key';
 END IF;
 IF p_action='upload' THEN
  IF r.status='pending' THEN RETURN to_jsonb(r)-'object_key'; END IF;
  IF r.created_at<clock_timestamp()-interval '15 minutes' THEN RAISE EXCEPTION 'REFERRAL_QR_UPLOAD_EXPIRED'; END IF;
  RETURN to_jsonb(r)-'object_key';
 END IF;
 -- A duplicate finalize cannot replace the immutable version chosen by SQL.
 IF r.status='pending' THEN RETURN to_jsonb(r); END IF;
 IF r.created_at<clock_timestamp()-interval '15 minutes' THEN RAISE EXCEPTION 'REFERRAL_QR_UPLOAD_EXPIRED'; END IF;
 v_ext:=CASE r.mime WHEN 'image/png' THEN 'png' WHEN 'image/jpeg' THEN 'jpg' ELSE 'webp' END;
 IF p_key IS NULL OR p_key !~ ('^referral-qr-review/'||p_user::text||'/'||r.id::text||'/[a-f0-9-]{36}[.]'||v_ext||'$') THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_PROFILE_INVALID'; END IF;
 UPDATE public.shadow_referral_qr_review_v1 SET status='pending',object_key=p_key,submitted_at=clock_timestamp() WHERE id=r.id RETURNING * INTO r;
 RETURN to_jsonb(r);
END; $$;

-- Private snapshot lookup only. The key is returned exclusively to the
-- trusted server for validation/signing. No payment status changes here.
CREATE OR REPLACE FUNCTION public.shadow_referral_admin_withdrawal_detail_server_v1(p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.shadow_referral_withdrawal_requests_v1%ROWTYPE; p public.shadow_referral_reader_payment_profiles_v1%ROWTYPE;
BEGIN
 PERFORM public.shadow_referral_require_enabled_v1();
 SELECT * INTO r FROM public.shadow_referral_withdrawal_requests_v1 WHERE id=p_request AND amount_usd>=10;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_NOT_FOUND'; END IF;
 SELECT * INTO p FROM public.shadow_referral_reader_payment_profiles_v1 WHERE id::text=r.payment_profile_snapshot->>'profile_id' AND user_id=r.user_id AND qr_object_key=r.payment_profile_snapshot->>'qr_object_key' AND bank_name=r.payment_profile_snapshot->>'bank_name' AND account_name=r.payment_profile_snapshot->>'account_name';
 RETURN jsonb_build_object('id',r.id,'user_id',r.user_id,'diamonds',r.diamonds::text,'amount_usd',r.amount_usd::text,'status',r.status,'requested_at',r.requested_at,'resolved_at',r.resolved_at,
  'payment_profile',CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id',p.id,'bank_name',p.bank_name,'account_name',p.account_name,'qr_object_key',p.qr_object_key) END);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_qr_review_server_v1(text,uuid,uuid,text,text,text,integer,text,integer),public.shadow_referral_admin_withdrawal_detail_server_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_qr_review_server_v1(text,uuid,uuid,text,text,text,integer,text,integer),public.shadow_referral_admin_withdrawal_detail_server_v1(uuid) TO service_role;
COMMIT;
