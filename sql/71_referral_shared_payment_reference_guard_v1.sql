-- STAGING FIRST. Installs a shared reference reservation; does NOT send money,
-- verify a bank transaction, expose a settlement RPC, or enable Referral.
-- Author-only duplicate behaviour remains unchanged. A new referral claim
-- cannot reuse an author reference; future author writes cannot reuse one
-- already reserved by referral. Old references remain reserved permanently.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
-- Prevent concurrent legacy writes between seeding and trigger installation.
LOCK TABLE public.shadow_referral_policy_v1,public.author_payouts,public.author_store_withdrawal_requests,public.shadow_referral_withdrawal_requests_v1,public.shadow_referral_withdrawal_payment_evidence_v1 IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
 IF NOT coalesce((SELECT NOT enabled FROM public.shadow_referral_policy_v1 WHERE id=1),false) THEN RAISE EXCEPTION 'REFERRAL_POLICY_MUST_BE_DISABLED'; END IF;
 IF NOT coalesce((SELECT rolsuper OR rolbypassrls FROM pg_catalog.pg_roles WHERE rolname=current_user),false) THEN RAISE EXCEPTION 'REFERRAL_INSTALLER_RLS_BYPASS_REQUIRED'; END IF;
 IF EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_requests_v1 w LEFT JOIN public.shadow_referral_withdrawal_payment_evidence_v1 e ON e.request_id=w.id WHERE w.status='completed' AND (e.request_id IS NULL OR e.payment_reference IS DISTINCT FROM w.payment_reference OR e.amount_usd IS DISTINCT FROM w.amount_usd OR e.profile_id::text IS DISTINCT FROM w.payment_profile_snapshot->>'profile_id' OR e.verified_by IS DISTINCT FROM w.handled_by)) OR EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_payment_evidence_v1 e LEFT JOIN public.shadow_referral_withdrawal_requests_v1 w ON w.id=e.request_id WHERE w.id IS NULL OR w.status<>'completed') THEN RAISE EXCEPTION 'REFERRAL_EXISTING_EVIDENCE_REQUIRES_REVIEW'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.shadow_referral_shared_payment_refs_v1 (
 reference_key bytea PRIMARY KEY CHECK(octet_length(reference_key)=32),
 program text NOT NULL CHECK(program IN ('author','referral')),
 request_id uuid,
 first_reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((program='referral')=(request_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS shadow_referral_shared_ref_request_v1 ON public.shadow_referral_shared_payment_refs_v1(request_id) WHERE program='referral';
ALTER TABLE public.shadow_referral_shared_payment_refs_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_shared_payment_refs_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_referral_shared_payment_refs_v1 FROM PUBLIC,anon,authenticated,service_role;
-- Case and whitespace are normalized conservatively; bank aliases, absent
-- references and different provider namespaces still require verification.
CREATE OR REPLACE FUNCTION public.shadow_referral_payment_reference_key_v1(p_ref text)
RETURNS bytea LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
 SELECT CASE WHEN n='' THEN NULL ELSE sha256(convert_to(n,'UTF8')) END
 FROM (SELECT lower(regexp_replace(btrim(p_ref),'[[:space:]]+','','g')) n) s
$$;
CREATE OR REPLACE FUNCTION public.shadow_referral_claim_shared_reference_v1(p_ref text,p_program text,p_request uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE k bytea; v_claim bytea;
BEGIN
 IF p_program IS NULL OR p_program NOT IN ('author','referral') OR ((p_program='referral') IS DISTINCT FROM (p_request IS NOT NULL)) THEN RAISE EXCEPTION 'REFERRAL_SHARED_REFERENCE_INVALID'; END IF;
 k:=public.shadow_referral_payment_reference_key_v1(p_ref);
 IF k IS NULL THEN
  IF p_program='author' THEN RETURN; END IF;
  RAISE EXCEPTION 'REFERRAL_PAYMENT_REFERENCE_REQUIRED';
 END IF;
 -- Unique-index arbitration serializes concurrent claims across all sources.
 -- Author-only duplicate reference behaviour is deliberately preserved.
 INSERT INTO public.shadow_referral_shared_payment_refs_v1 AS existing(reference_key,program,request_id)
 VALUES(k,p_program,p_request)
 ON CONFLICT(reference_key) DO UPDATE SET reference_key=excluded.reference_key
 WHERE existing.program=excluded.program AND existing.request_id IS NOT DISTINCT FROM excluded.request_id
 RETURNING reference_key INTO v_claim;
 IF v_claim IS NULL THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_REFERENCE_CONFLICT'; END IF;
END $$;
-- Import all nonempty historical author references, including failed/archived
-- rows. Do not rewrite the author rows or erase any historic reservations.
INSERT INTO public.shadow_referral_shared_payment_refs_v1(reference_key,program)
SELECT DISTINCT k,'author' FROM (
 SELECT public.shadow_referral_payment_reference_key_v1(transfer_reference) k FROM public.author_payouts
 UNION ALL SELECT public.shadow_referral_payment_reference_key_v1(paid_transaction_id) FROM public.author_store_withdrawal_requests
) s WHERE k IS NOT NULL ON CONFLICT(reference_key) DO NOTHING;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM (SELECT transfer_reference ref FROM public.author_payouts UNION ALL SELECT paid_transaction_id FROM public.author_store_withdrawal_requests) a JOIN public.shadow_referral_shared_payment_refs_v1 c ON c.reference_key=public.shadow_referral_payment_reference_key_v1(a.ref) WHERE c.program<>'author') THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_REFERENCE_CONFLICT'; END IF;
END $$;
DO $$ DECLARE e record; BEGIN
 FOR e IN SELECT request_id,payment_reference FROM public.shadow_referral_withdrawal_payment_evidence_v1 LOOP
  PERFORM public.shadow_referral_claim_shared_reference_v1(e.payment_reference,'referral',e.request_id);
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.shadow_referral_author_reference_trigger_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ref text;
BEGIN
 IF TG_RELID='public.author_payouts'::regclass THEN
  ref:=NEW.transfer_reference;
  IF TG_OP='UPDATE' THEN IF NEW.transfer_reference IS NOT DISTINCT FROM OLD.transfer_reference THEN RETURN NEW; END IF; END IF;
 ELSIF TG_RELID='public.author_store_withdrawal_requests'::regclass THEN
  ref:=NEW.paid_transaction_id;
  IF TG_OP='UPDATE' THEN IF NEW.paid_transaction_id IS NOT DISTINCT FROM OLD.paid_transaction_id THEN RETURN NEW; END IF; END IF;
 ELSE RAISE EXCEPTION 'REFERRAL_SHARED_REFERENCE_INVALID'; END IF;
 PERFORM public.shadow_referral_claim_shared_reference_v1(ref,'author',NULL);
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.shadow_referral_evidence_reference_trigger_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_EVIDENCE_IMMUTABLE'; END IF;
  RETURN NEW;
 END IF;
 PERFORM public.shadow_referral_claim_shared_reference_v1(NEW.payment_reference,'referral',NEW.request_id);
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.shadow_referral_require_settlement_evidence_trigger_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.status='completed' THEN
  IF NOT EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_payment_evidence_v1 e JOIN public.shadow_referral_shared_payment_refs_v1 c ON c.reference_key=public.shadow_referral_payment_reference_key_v1(e.payment_reference) AND c.program='referral' AND c.request_id=e.request_id WHERE e.request_id=NEW.id AND e.payment_reference=NEW.payment_reference AND e.amount_usd=NEW.amount_usd AND e.profile_id::text=NEW.payment_profile_snapshot->>'profile_id' AND e.verified_by=NEW.handled_by) THEN RAISE EXCEPTION 'REFERRAL_PAYMENT_PROOF_REQUIRED'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS shadow_referral_author_story_reference_v1 ON public.author_payouts;
CREATE TRIGGER shadow_referral_author_story_reference_v1 BEFORE INSERT OR UPDATE OF transfer_reference ON public.author_payouts FOR EACH ROW EXECUTE FUNCTION public.shadow_referral_author_reference_trigger_v1();
DROP TRIGGER IF EXISTS shadow_referral_author_store_reference_v1 ON public.author_store_withdrawal_requests;
CREATE TRIGGER shadow_referral_author_store_reference_v1 BEFORE INSERT OR UPDATE OF paid_transaction_id ON public.author_store_withdrawal_requests FOR EACH ROW EXECUTE FUNCTION public.shadow_referral_author_reference_trigger_v1();
DROP TRIGGER IF EXISTS shadow_referral_evidence_reference_v1 ON public.shadow_referral_withdrawal_payment_evidence_v1;
CREATE TRIGGER shadow_referral_evidence_reference_v1 BEFORE INSERT OR UPDATE ON public.shadow_referral_withdrawal_payment_evidence_v1 FOR EACH ROW EXECUTE FUNCTION public.shadow_referral_evidence_reference_trigger_v1();
DROP TRIGGER IF EXISTS shadow_referral_require_settlement_evidence_v1 ON public.shadow_referral_withdrawal_requests_v1;
CREATE TRIGGER shadow_referral_require_settlement_evidence_v1 BEFORE INSERT OR UPDATE OF status,payment_reference,amount_usd,payment_profile_snapshot,handled_by,id ON public.shadow_referral_withdrawal_requests_v1 FOR EACH ROW EXECUTE FUNCTION public.shadow_referral_require_settlement_evidence_trigger_v1();
REVOKE ALL ON FUNCTION public.shadow_referral_payment_reference_key_v1(text),public.shadow_referral_claim_shared_reference_v1(text,text,uuid),public.shadow_referral_author_reference_trigger_v1(),public.shadow_referral_evidence_reference_trigger_v1(),public.shadow_referral_require_settlement_evidence_trigger_v1() FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE public.shadow_referral_shared_payment_refs_v1 IS 'Permanent cross-program normalized reference reservations; does not establish bank settlement or prevent an external duplicate transfer. Author-only conflicts deliberately remain legacy behavior.';
COMMIT;
