-- Request-based only. No automatic creation from balances; no payment trigger.
-- Later shared withdrawal adapter must verify payment profile and ownership.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_withdrawal_requests_v1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.shadow_referral_wallets_v1(user_id) ON DELETE RESTRICT,
  request_key text NOT NULL CHECK (length(request_key) BETWEEN 1 AND 250),
  diamonds numeric(24,8) NOT NULL CHECK (diamonds>0),
  usd_per_diamond numeric(24,12) NOT NULL CHECK (usd_per_diamond>0),
  amount_usd numeric(14,2) NOT NULL CHECK (amount_usd>=10),
  payment_profile_snapshot jsonb NOT NULL CHECK (jsonb_typeof(payment_profile_snapshot)='object' AND payment_profile_snapshot<>'{}'::jsonb),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','rejected','cancelled')),
  payment_reference text,
  handled_by uuid,
  admin_note text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CONSTRAINT shadow_referral_withdrawal_once_v1 UNIQUE(user_id,request_key),
  CONSTRAINT shadow_referral_withdrawal_amount_v1 CHECK (diamonds*usd_per_diamond>=10 AND amount_usd=round(diamonds*usd_per_diamond,2)),
  CONSTRAINT shadow_referral_withdrawal_resolution_v1 CHECK (
    (status IN ('pending','processing') AND resolved_at IS NULL) OR
    (status IN ('completed','rejected','cancelled') AND resolved_at IS NOT NULL)
  ),
  CONSTRAINT shadow_referral_withdrawal_paid_v1 CHECK (status<>'completed' OR (handled_by IS NOT NULL AND payment_reference IS NOT NULL AND length(btrim(payment_reference))>0))
);
CREATE UNIQUE INDEX IF NOT EXISTS shadow_referral_withdrawal_open_v1 ON public.shadow_referral_withdrawal_requests_v1(user_id) WHERE status IN ('pending','processing');
CREATE UNIQUE INDEX IF NOT EXISTS shadow_referral_withdrawal_payment_ref_v1 ON public.shadow_referral_withdrawal_requests_v1(payment_reference) WHERE status='completed';
CREATE INDEX IF NOT EXISTS shadow_referral_withdrawal_user_page_v1 ON public.shadow_referral_withdrawal_requests_v1(user_id,requested_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS shadow_referral_withdrawal_admin_page_v1 ON public.shadow_referral_withdrawal_requests_v1(status,requested_at DESC,id DESC);
ALTER TABLE public.shadow_referral_withdrawal_requests_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_withdrawal_requests_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_referral_withdrawal_requests_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.shadow_referral_withdrawal_requests_v1 TO service_role;
COMMENT ON TABLE public.shadow_referral_withdrawal_requests_v1 IS 'Admin queue reads explicit accepted requests only. Future request RPC must lock wallet and reserve diamonds in same transaction; completion settles reserve once, cancellation/rejection releases it. Rate/profile are server-validated snapshots; do not store secrets or public QR URLs here.';
COMMIT;
