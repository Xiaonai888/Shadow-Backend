-- Batch 02 | Referral-only wallet. No changes to existing reader/author wallets.
-- All writes must later be made by trusted transactional functions, not clients.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_wallets_v1 (
  user_id uuid PRIMARY KEY REFERENCES public.shadow_referral_codes_v1(user_id) ON DELETE RESTRICT,
  balance_diamonds numeric(24,8) NOT NULL DEFAULT 0 CHECK (balance_diamonds >= 0),
  reserved_diamonds numeric(24,8) NOT NULL DEFAULT 0 CHECK (reserved_diamonds >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shadow_referral_wallet_reserve_v1 CHECK (reserved_diamonds <= balance_diamonds)
);
CREATE TABLE IF NOT EXISTS public.shadow_referral_ledger_v1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.shadow_referral_wallets_v1(user_id) ON DELETE RESTRICT,
  event_kind text NOT NULL,
  source_key text NOT NULL CHECK (length(source_key) BETWEEN 1 AND 250),
  balance_delta numeric(24,8) NOT NULL,
  reserved_delta numeric(24,8) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shadow_referral_ledger_once_v1 UNIQUE (user_id,event_kind,source_key),
  CONSTRAINT shadow_referral_ledger_delta_v1 CHECK (
    (event_kind='commission' AND balance_delta>0 AND reserved_delta=0) OR
    (event_kind IN ('commission_reversal','transfer') AND balance_delta<0 AND reserved_delta=0) OR
    (event_kind='withdrawal_reserve' AND balance_delta=0 AND reserved_delta>0) OR
    (event_kind='withdrawal_release' AND balance_delta=0 AND reserved_delta<0) OR
    (event_kind='withdrawal_paid' AND balance_delta<0 AND reserved_delta=balance_delta)
  )
);
CREATE INDEX IF NOT EXISTS shadow_referral_ledger_page_v1 ON public.shadow_referral_ledger_v1(user_id,created_at DESC,id DESC);
ALTER TABLE public.shadow_referral_wallets_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_wallets_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_ledger_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_ledger_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_referral_wallets_v1,public.shadow_referral_ledger_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.shadow_referral_wallets_v1,public.shadow_referral_ledger_v1 TO service_role;
COMMENT ON TABLE public.shadow_referral_wallets_v1 IS 'Available = balance - reserved. Lock wallet row and atomically append ledger on any mutation. No reader wallet deposits into this wallet.';
COMMENT ON TABLE public.shadow_referral_ledger_v1 IS 'Append-only referral accounting. Stable server-derived source_key required. Reversals require a verified original event and reconciliation; never silently discard debt.';
COMMIT;
