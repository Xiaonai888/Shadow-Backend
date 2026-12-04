-- New isolated foundation. Does not modify existing payment/author tables.
-- Keep disabled until all integration and regression gates pass.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_policy_v1 (
  id smallint PRIMARY KEY CHECK (id=1),
  enabled boolean NOT NULL DEFAULT false,
  commission_bps integer NOT NULL DEFAULT 1000 CHECK (commission_bps=1000),
  excluded_price_ratio_bps integer NOT NULL DEFAULT 5000 CHECK (excluded_price_ratio_bps=5000),
  commission_years integer NOT NULL DEFAULT 1 CHECK (commission_years=1),
  min_withdrawal_usd numeric(12,2) NOT NULL DEFAULT 10.00 CHECK (min_withdrawal_usd=10.00),
  page_size integer NOT NULL DEFAULT 10 CHECK (page_size=10),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.shadow_referral_policy_v1(id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.shadow_referral_policy_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_policy_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_referral_policy_v1 FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.shadow_referral_policy_v1 TO service_role;
COMMENT ON TABLE public.shadow_referral_policy_v1 IS 'Disabled referral policy foundation; privileged mutations must be implemented separately. Actual paid diamonds are the commission base; no automatic withdrawal creation.';
COMMIT;
