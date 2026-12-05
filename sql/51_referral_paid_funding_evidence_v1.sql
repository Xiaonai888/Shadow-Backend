-- Private provenance only, not another spendable wallet. Never backfill old balances.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_paid_funding_v1 (
 user_id uuid PRIMARY KEY REFERENCES public.user_wallets(user_id) ON DELETE CASCADE,
 verified_remaining numeric(20,6) NOT NULL DEFAULT 0 CHECK (verified_remaining >= 0 AND verified_remaining::text NOT IN ('NaN','Infinity','-Infinity')),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.shadow_referral_paid_credit_evidence_v1 (
 payment_id uuid PRIMARY KEY REFERENCES public.payment_transactions(id),
 user_id uuid NOT NULL,
 provider_reference text NOT NULL UNIQUE CHECK(length(provider_reference) BETWEEN 1 AND 200),
 diamonds numeric(20,6) NOT NULL CHECK(diamonds > 0 AND diamonds::text NOT IN ('NaN','Infinity','-Infinity')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.shadow_referral_paid_unlock_evidence_v1 (
 unlock_transaction_id uuid PRIMARY KEY REFERENCES public.episode_unlock_transactions(id),
 user_id uuid NOT NULL,
 purchase_key text NOT NULL,
 paid_diamonds numeric(20,6) NOT NULL CHECK(paid_diamonds > 0 AND paid_diamonds::text NOT IN ('NaN','Infinity','-Infinity')),
 original_diamonds numeric(20,6) NOT NULL CHECK(original_diamonds >= paid_diamonds AND original_diamonds::text NOT IN ('NaN','Infinity','-Infinity')),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.shadow_referral_paid_funding_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_paid_credit_evidence_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_paid_unlock_evidence_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_referral_paid_funding_v1,public.shadow_referral_paid_credit_evidence_v1,public.shadow_referral_paid_unlock_evidence_v1 FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE public.shadow_referral_paid_funding_v1 IS 'Conservative verified lower bound only; positive unknown wallet changes do not increase it. No historic balance backfill.';
COMMIT;
