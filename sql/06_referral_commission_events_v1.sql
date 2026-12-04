-- Record only successful eligible unlocks. No trigger or income integration here.
-- The later atomic integration must check policy, canonical source, funding,
-- payment status, promotion exclusions, and binding timestamps server-side.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_commissions_v1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_unlock_key text NOT NULL UNIQUE CHECK (length(source_unlock_key) BETWEEN 1 AND 250),
  reader_id uuid NOT NULL REFERENCES public.shadow_referral_links_v1(reader_id) ON DELETE RESTRICT,
  author_id uuid NOT NULL,
  original_price_diamonds numeric(24,4) NOT NULL CHECK (original_price_diamonds>0),
  actual_paid_diamonds numeric(24,4) NOT NULL CHECK (actual_paid_diamonds>0),
  original_author_income_diamonds numeric(24,8) NOT NULL,
  commission_bps integer NOT NULL DEFAULT 1000 CHECK (commission_bps=1000),
  commission_diamonds numeric(24,8) GENERATED ALWAYS AS (actual_paid_diamonds*0.10) STORED,
  net_author_income_diamonds numeric(24,8) GENERATED ALWAYS AS (original_author_income_diamonds-actual_paid_diamonds*0.10) STORED,
  unlocked_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shadow_referral_commission_ratio_v1 CHECK (actual_paid_diamonds<=original_price_diamonds AND actual_paid_diamonds*2>original_price_diamonds),
  CONSTRAINT shadow_referral_commission_author_v1 CHECK (original_author_income_diamonds>=actual_paid_diamonds*0.10 AND original_author_income_diamonds<=actual_paid_diamonds)
);
CREATE INDEX IF NOT EXISTS shadow_referral_commission_reader_page_v1 ON public.shadow_referral_commissions_v1(reader_id,unlocked_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS shadow_referral_commission_author_page_v1 ON public.shadow_referral_commissions_v1(author_id,unlocked_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS public.shadow_referral_commission_reversals_v1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  commission_id uuid NOT NULL REFERENCES public.shadow_referral_commissions_v1(id) ON DELETE RESTRICT,
  refund_source_key text NOT NULL UNIQUE CHECK (length(refund_source_key) BETWEEN 1 AND 250),
  reversed_diamonds numeric(24,8) NOT NULL CHECK (reversed_diamonds>0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shadow_referral_reversal_commission_v1 ON public.shadow_referral_commission_reversals_v1(commission_id);
ALTER TABLE public.shadow_referral_commissions_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_commissions_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_commission_reversals_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_commission_reversals_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_referral_commissions_v1,public.shadow_referral_commission_reversals_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.shadow_referral_commissions_v1,public.shadow_referral_commission_reversals_v1 TO service_role;
COMMENT ON TABLE public.shadow_referral_commissions_v1 IS 'Commission = 10% of actual paid. Author deduction is exactly commission; preserve all other existing allocations. Source key must identify canonical successful unlock, not request ID.';
COMMENT ON TABLE public.shadow_referral_commission_reversals_v1 IS 'Trusted future refund integration must lock original commission and enforce cumulative reversal <= original commission. No direct mutation granted.';
COMMIT;
