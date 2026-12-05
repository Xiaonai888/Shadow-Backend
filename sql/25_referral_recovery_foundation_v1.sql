-- Batch 12. Isolated recovery records; no change to legacy wallets or payments.
-- A refund is recorded in full, even if its commission has already been spent.
-- Recovery policy: collect only unreserved referral earnings; never create a negative wallet.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_recovery_v1 (
 reversal_id uuid PRIMARY KEY REFERENCES public.shadow_referral_commission_reversals_v1(id) ON DELETE RESTRICT,
 user_id uuid NOT NULL REFERENCES public.shadow_referral_wallets_v1(user_id) ON DELETE RESTRICT,
 owed_diamonds numeric(24,8) NOT NULL CHECK(owed_diamonds>0),
 recovered_diamonds numeric(24,8) NOT NULL DEFAULT 0 CHECK(recovered_diamonds>=0 AND recovered_diamonds<=owed_diamonds),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shadow_referral_recovery_open_v1 ON public.shadow_referral_recovery_v1(user_id,created_at,reversal_id) WHERE recovered_diamonds<owed_diamonds;
ALTER TABLE public.shadow_referral_recovery_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_recovery_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_referral_recovery_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.shadow_referral_recovery_v1 TO service_role;
COMMENT ON TABLE public.shadow_referral_recovery_v1 IS 'Per-refund recovery obligation. Full reversal is in commission_reversals; recovered amount corresponds to actual negative ledger entries. Outstanding is never taken from reserved bank payments.';
COMMIT;
