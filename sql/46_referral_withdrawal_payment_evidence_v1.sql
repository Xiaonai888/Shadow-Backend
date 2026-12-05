-- Independent bank proof must be verified by the existing trusted payment service.
-- This table binds proof to a single referral request and prevents local reuse.
-- Cross-program bank-reference/proof reuse must also be checked by the shared service.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_withdrawal_payment_evidence_v1 (
 request_id uuid PRIMARY KEY REFERENCES public.shadow_referral_withdrawal_requests_v1(id) ON DELETE RESTRICT,
 proof_id uuid NOT NULL UNIQUE,
 payment_reference text NOT NULL CHECK(length(btrim(payment_reference)) BETWEEN 4 AND 120),
 amount_usd numeric(14,2) NOT NULL CHECK(amount_usd>=10 AND amount_usd::text NOT IN ('NaN','Infinity','-Infinity')),
 profile_id uuid NOT NULL REFERENCES public.shadow_referral_reader_payment_profiles_v1(id) ON DELETE RESTRICT,
 verified_by uuid NOT NULL,
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS shadow_referral_payment_evidence_reference_v1 ON public.shadow_referral_withdrawal_payment_evidence_v1(lower(btrim(payment_reference)));
ALTER TABLE public.shadow_referral_withdrawal_payment_evidence_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_withdrawal_payment_evidence_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_referral_withdrawal_payment_evidence_v1 FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE public.shadow_referral_withdrawal_payment_evidence_v1 IS 'Internal evidence binding. No bank payment performed by SQL. Shared verifier must confirm actual bank settlement, exact amount, currency, beneficiary, proof identity and cross-program uniqueness.';
COMMIT;
