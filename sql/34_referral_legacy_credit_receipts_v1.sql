-- Verified against the 2026-12-05 legacy schema audit. No existing rows changed.
-- The receipt is an idempotency and provenance record, not a spendable balance.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_legacy_credit_receipts_v1 (
 user_id uuid NOT NULL REFERENCES public.shadow_referral_codes_v1(user_id) ON DELETE RESTRICT,
 credit_kind text NOT NULL CHECK (credit_kind IN ('transfer','reward')),
 source_key text NOT NULL CHECK (length(source_key) BETWEEN 1 AND 250),
 diamonds numeric(20,6) NOT NULL DEFAULT 0 CHECK (diamonds>=0),
 coins bigint NOT NULL DEFAULT 0 CHECK (coins>=0),
 vouchers bigint NOT NULL DEFAULT 0 CHECK (vouchers>=0),
 diamond_balance_after numeric(20,6) NOT NULL CHECK (diamond_balance_after>=0),
 coin_balance_after integer NOT NULL CHECK (coin_balance_after>=0),
 voucher_balance_after integer NOT NULL CHECK (voucher_balance_after>=0),
 reward_history_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(user_id,credit_kind,source_key),
 CHECK ((credit_kind='transfer' AND diamonds>=1 AND diamonds=trunc(diamonds) AND coins=0 AND vouchers=0 AND reward_history_id IS NULL)
 OR (credit_kind='reward' AND diamonds=0 AND (coins>0 OR vouchers>0) AND reward_history_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS shadow_referral_legacy_credit_history_v1 ON public.shadow_referral_legacy_credit_receipts_v1(user_id,created_at DESC);
ALTER TABLE public.shadow_referral_legacy_credit_receipts_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_legacy_credit_receipts_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_referral_legacy_credit_receipts_v1 FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE public.shadow_referral_legacy_credit_receipts_v1 IS 'Atomic legacy credit evidence; transferred diamonds originate from Referral, not new purchases. Full spend-level funding provenance still requires canonical integration.';
COMMIT;
