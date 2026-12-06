-- REVIEW / STAGING ONLY. Explicit alternative to independent bank verification.
-- A human Owner checks the actual USD transfer and beneficiary in the bank app,
-- and the trusted backend verifies the immutable private R2 receipt. A receipt
-- image or checkbox alone is NOT independent bank evidence. Never sends money.
-- This migration deliberately grants NO service_role EXECUTE. Do not expose
-- the RPC until the Owner approves manual settlement and the full HTTP/R2 path
-- is tested. Existing independent verification and author flows remain intact.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
DO $$ BEGIN
 IF NOT coalesce((SELECT NOT enabled FROM public.shadow_referral_policy_v1 WHERE id=1),false) THEN
  RAISE EXCEPTION 'REFERRAL_POLICY_MUST_BE_DISABLED';
 END IF;
 IF NOT coalesce((SELECT rolsuper OR rolbypassrls FROM pg_catalog.pg_roles WHERE rolname=current_user),false) THEN
  RAISE EXCEPTION 'REFERRAL_INSTALLER_RLS_BYPASS_REQUIRED';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.shadow_referral_withdrawal_requests_v1'::regclass AND tgname='shadow_referral_require_settlement_evidence_v1' AND tgenabled IN ('O','A')) OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.shadow_referral_withdrawal_payment_evidence_v1'::regclass AND tgname='shadow_referral_evidence_reference_v1' AND tgenabled IN ('O','A')) THEN
  RAISE EXCEPTION 'REFERRAL_SHARED_REFERENCE_GUARD_REQUIRED';
 END IF;
END $$;
-- Preserve original evidence rows, explicitly distinguish manual attestation.
ALTER TABLE public.shadow_referral_withdrawal_payment_evidence_v1
 ADD COLUMN IF NOT EXISTS verification_method text NOT NULL DEFAULT 'independent_bank';
ALTER TABLE public.shadow_referral_withdrawal_payment_evidence_v1
 DROP CONSTRAINT IF EXISTS shadow_referral_evidence_verification_method_v1;
ALTER TABLE public.shadow_referral_withdrawal_payment_evidence_v1
 ADD CONSTRAINT shadow_referral_evidence_verification_method_v1 CHECK(verification_method IN ('independent_bank','owner_bank_app_receipt'));
CREATE TABLE IF NOT EXISTS public.shadow_referral_manual_settlement_v1 (
 request_id uuid PRIMARY KEY REFERENCES public.shadow_referral_withdrawal_requests_v1(id) ON DELETE RESTRICT,
 proof_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 phase text NOT NULL DEFAULT 'started' CHECK(phase IN ('started','recorded','completed','rejected')),
 started_by uuid NOT NULL,
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 payment_reference text,
 amount_usd numeric(14,2),
 recorded_by uuid,
 recorded_at timestamptz,
 bank_review_note text,
 receipt_key text UNIQUE,
 completed_by uuid,
 completed_at timestamptz,
 rejected_by uuid,
 rejected_at timestamptz,
 rejection_note text,
 CHECK ((phase IN ('recorded','completed'))=(payment_reference IS NOT NULL)),
 CHECK ((payment_reference IS NOT NULL)=(amount_usd IS NOT NULL AND recorded_by IS NOT NULL AND recorded_at IS NOT NULL AND bank_review_note IS NOT NULL)),
 CHECK (payment_reference IS NULL OR length(btrim(payment_reference)) BETWEEN 4 AND 120),
 CHECK (amount_usd IS NULL OR (amount_usd>=10 AND amount_usd::text NOT IN ('NaN','Infinity','-Infinity'))),
 CHECK ((phase='completed')=(receipt_key IS NOT NULL AND completed_by IS NOT NULL AND completed_at IS NOT NULL)),
 CHECK ((phase='rejected')=(rejected_by IS NOT NULL AND rejected_at IS NOT NULL AND rejection_note IS NOT NULL))
);
ALTER TABLE public.shadow_referral_manual_settlement_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_manual_settlement_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_referral_manual_settlement_v1 FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE public.shadow_referral_manual_settlement_v1 IS 'Owner bank-app attestation workflow. Recorded bank reference is permanent; no rejection after record; completion uses immutable private receipt. Not an independent bank API.';
COMMENT ON COLUMN public.shadow_referral_withdrawal_payment_evidence_v1.verification_method IS 'independent_bank or explicitly authorized manual Owner bank-app verification with private receipt; never treat manual as an independent bank API result.';

CREATE OR REPLACE FUNCTION public.shadow_referral_manual_settlement_server_v1(
 p_action text,p_request uuid,p_actor uuid,p_reference text DEFAULT NULL,
 p_amount_usd numeric DEFAULT NULL,p_receipt_key text DEFAULT NULL,
 p_note text DEFAULT NULL,p_bank_attested boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_user uuid; v_profile uuid; v_ref text:=btrim(p_reference); v_note text:=btrim(p_note);
 r public.shadow_referral_withdrawal_requests_v1%ROWTYPE;
 m public.shadow_referral_manual_settlement_v1%ROWTYPE;
 e public.shadow_referral_withdrawal_payment_evidence_v1%ROWTYPE;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('inspect','start','record','complete','reject_no_transfer') OR p_request IS NULL OR p_actor IS NULL OR p_bank_attested IS NULL THEN RAISE EXCEPTION 'REFERRAL_MANUAL_INVALID'; END IF;
 IF p_action IN ('inspect','start') AND (p_reference IS NOT NULL OR p_amount_usd IS NOT NULL OR p_receipt_key IS NOT NULL OR p_note IS NOT NULL OR p_bank_attested) THEN RAISE EXCEPTION 'REFERRAL_MANUAL_INVALID'; END IF;
 IF p_action='record' AND (v_ref IS NULL OR length(v_ref) NOT BETWEEN 4 AND 120 OR v_ref~'[[:cntrl:]]' OR p_amount_usd IS NULL OR p_amount_usd::text IN ('NaN','Infinity','-Infinity') OR p_amount_usd<10 OR p_amount_usd<>round(p_amount_usd,2) OR p_receipt_key IS NOT NULL OR v_note IS NULL OR length(v_note) NOT BETWEEN 2 AND 500 OR v_note~'[[:cntrl:]]' OR NOT p_bank_attested) THEN RAISE EXCEPTION 'REFERRAL_MANUAL_INVALID'; END IF;
 IF p_action='complete' AND (v_ref IS NULL OR length(v_ref) NOT BETWEEN 4 AND 120 OR p_amount_usd IS NULL OR p_amount_usd::text IN ('NaN','Infinity','-Infinity') OR p_amount_usd<10 OR p_amount_usd<>round(p_amount_usd,2) OR p_receipt_key IS NULL OR p_receipt_key !~ ('^referral-payout-receipts/'||p_request::text||'/r2-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}[.](png|jpg|webp)$') OR p_note IS NOT NULL OR NOT p_bank_attested) THEN RAISE EXCEPTION 'REFERRAL_MANUAL_INVALID'; END IF;
 IF p_action='reject_no_transfer' AND (p_reference IS NOT NULL OR p_amount_usd IS NOT NULL OR p_receipt_key IS NOT NULL OR v_note IS NULL OR length(v_note) NOT BETWEEN 2 AND 500 OR v_note~'[[:cntrl:]]' OR NOT p_bank_attested) THEN RAISE EXCEPTION 'REFERRAL_MANUAL_INVALID'; END IF;
 -- Owner authentication, PIN, safe mode and R2 verification are prerequisites
 -- enforced by the trusted backend, not values supplied by a reader.
 -- Start obeys policy; existing settlements remain recoverable when policy is
 -- disabled. Same lock order as reserve/cancel/refund recovery (wallet then request).
 IF p_action='start' THEN
  PERFORM 1 FROM public.shadow_referral_policy_v1 WHERE id=1 FOR SHARE;
 END IF;
 SELECT user_id INTO v_user FROM public.shadow_referral_withdrawal_requests_v1 WHERE id=p_request;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_NOT_FOUND'; END IF;
 PERFORM 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=v_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WALLET_NOT_FOUND'; END IF;
 SELECT * INTO r FROM public.shadow_referral_withdrawal_requests_v1 WHERE id=p_request AND user_id=v_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_NOT_FOUND'; END IF;
 SELECT * INTO m FROM public.shadow_referral_manual_settlement_v1 WHERE request_id=r.id FOR UPDATE;
 IF p_action='inspect' THEN
  RETURN jsonb_build_object('id',r.id,'user_id',r.user_id,'status',r.status,'phase',m.phase,'amount_usd',r.amount_usd::text,'diamonds',r.diamonds::text,'reference',m.payment_reference,'receipt_key',m.receipt_key);
 END IF;
 -- Verify frozen beneficiary/profile. Retired profiles can still settle the
 -- original snapshot; never silently substitute the user's latest QR.
 IF p_action IN ('start','record','complete') THEN
  SELECT p.id INTO v_profile FROM public.shadow_referral_reader_payment_profiles_v1 p
  WHERE p.id::text=r.payment_profile_snapshot->>'profile_id' AND p.user_id=v_user
    AND p.qr_object_key=r.payment_profile_snapshot->>'qr_object_key'
    AND p.bank_name=r.payment_profile_snapshot->>'bank_name'
    AND p.account_name=r.payment_profile_snapshot->>'account_name';
  IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_PROFILE_MISMATCH'; END IF;
 END IF;
 IF p_action='start' THEN
  IF m.phase='started' AND r.status='processing' AND m.started_by=p_actor THEN NULL; -- retry, no new bank instruction
  ELSIF m.request_id IS NULL AND r.status='pending' AND r.payment_reference IS NULL AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_payment_evidence_v1 WHERE request_id=r.id) THEN
   PERFORM public.shadow_referral_require_enabled_v1();
   r:=public.shadow_referral_resolve_withdrawal_v1(v_user,r.id,'processing',p_actor,NULL,NULL);
   INSERT INTO public.shadow_referral_manual_settlement_v1(request_id,started_by) VALUES(r.id,p_actor) RETURNING * INTO m;
  ELSE RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_INVALID_TRANSITION'; END IF;
 ELSIF p_action='record' THEN
  IF p_amount_usd<>r.amount_usd THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_AMOUNT_MISMATCH'; END IF;
  IF m.phase IN ('recorded','completed') AND r.status IN ('processing','completed') THEN
   IF m.payment_reference IS DISTINCT FROM v_ref OR m.amount_usd IS DISTINCT FROM p_amount_usd OR m.recorded_by IS DISTINCT FROM p_actor OR m.bank_review_note IS DISTINCT FROM v_note THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_REPLAY_MISMATCH'; END IF;
  ELSIF m.phase='started' AND r.status='processing' AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_payment_evidence_v1 WHERE request_id=r.id) THEN
   -- Reserve reference BEFORE upload, across author/referral payouts. Never
   -- release it or allow a different reference after an ambiguous HTTP retry.
   PERFORM public.shadow_referral_claim_shared_reference_v1(v_ref,'referral',r.id);
   UPDATE public.shadow_referral_manual_settlement_v1 SET phase='recorded',payment_reference=v_ref,amount_usd=p_amount_usd,recorded_by=p_actor,recorded_at=clock_timestamp(),bank_review_note=v_note WHERE request_id=r.id RETURNING * INTO m;
  ELSE RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_INVALID_TRANSITION'; END IF;
 ELSIF p_action='complete' THEN
  IF p_amount_usd<>r.amount_usd OR m.amount_usd IS DISTINCT FROM p_amount_usd OR m.payment_reference IS DISTINCT FROM v_ref THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_REPLAY_MISMATCH'; END IF;
  IF m.phase='completed' AND r.status='completed' THEN
   SELECT * INTO e FROM public.shadow_referral_withdrawal_payment_evidence_v1 WHERE request_id=r.id;
   IF NOT FOUND OR m.receipt_key IS DISTINCT FROM p_receipt_key OR m.completed_by IS DISTINCT FROM p_actor OR e.proof_id IS DISTINCT FROM m.proof_id OR e.payment_reference IS DISTINCT FROM v_ref OR e.amount_usd IS DISTINCT FROM p_amount_usd OR e.profile_id IS DISTINCT FROM v_profile OR e.verification_method<>'owner_bank_app_receipt' OR e.verified_by IS DISTINCT FROM p_actor THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_REPLAY_MISMATCH'; END IF;
  ELSIF m.phase='recorded' AND r.status='processing' THEN
   -- The trusted service must verify the immutable private R2 object before
   -- invoking this branch. An arbitrary client receipt path is not proof.
   PERFORM public.shadow_referral_claim_shared_reference_v1(v_ref,'referral',r.id);
   UPDATE public.shadow_referral_manual_settlement_v1 SET phase='completed',receipt_key=p_receipt_key,completed_by=p_actor,completed_at=clock_timestamp() WHERE request_id=r.id RETURNING * INTO m;
   INSERT INTO public.shadow_referral_withdrawal_payment_evidence_v1(request_id,proof_id,payment_reference,amount_usd,profile_id,verified_by,verification_method)
   VALUES(r.id,m.proof_id,v_ref,p_amount_usd,v_profile,p_actor,'owner_bank_app_receipt');
   r:=public.shadow_referral_resolve_withdrawal_v1(v_user,r.id,'completed',p_actor,v_ref,m.bank_review_note);
  ELSE RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_INVALID_TRANSITION'; END IF;
 ELSE
  -- ONLY an explicit, independently reviewed by human Owner no-transfer
  -- attestation before any reference/evidence is recorded. Never release a
  -- recorded transfer, even if receipt upload or confirmation failed.
  IF m.phase='rejected' AND r.status='rejected' AND m.rejected_by=p_actor AND m.rejection_note=v_note THEN NULL;
  ELSIF m.phase='started' AND r.status='processing' AND r.payment_reference IS NULL AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_shared_payment_refs_v1 WHERE program='referral' AND request_id=r.id) AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_payment_evidence_v1 WHERE request_id=r.id) THEN
   r:=public.shadow_referral_resolve_withdrawal_v1(v_user,r.id,'rejected',p_actor,NULL,v_note);
   UPDATE public.shadow_referral_manual_settlement_v1 SET phase='rejected',rejected_by=p_actor,rejected_at=clock_timestamp(),rejection_note=v_note WHERE request_id=r.id RETURNING * INTO m;
  ELSE RAISE EXCEPTION 'REFERRAL_WITHDRAWAL_INVALID_TRANSITION'; END IF;
 END IF;
 RETURN jsonb_build_object('id',r.id,'user_id',r.user_id,'status',r.status,'phase',m.phase,'amount_usd',r.amount_usd::text,'diamonds',r.diamonds::text,'reference',m.payment_reference,'receipt_key',m.receipt_key);
END $$;
REVOKE ALL ON FUNCTION public.shadow_referral_manual_settlement_server_v1(text,uuid,uuid,text,numeric,text,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.shadow_referral_manual_settlement_server_v1(text,uuid,uuid,text,numeric,text,text,boolean) IS 'Disabled deployment artifact: no API role grants. Owner bank-app manual attestation only. Do not enable without reviewed Owner/PIN/R2 adapter and explicit policy approval.';
COMMIT;
