-- Batch 04 / 14. Native-currency seller commission journal foundation.
-- No money is moved. No existing table, trigger, or referral ledger is changed.
-- Future canonical payment adapter must record the event, author deduction and
-- shared-wallet credit atomically; never insert a journal row as an HTTP side effect.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_seller_commissions_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sale_kind text NOT NULL CHECK (sale_kind IN ('episode','pdf')),
 source_key text NOT NULL CHECK (char_length(source_key) BETWEEN 1 AND 250 AND source_key=btrim(source_key)),
 attribution_id uuid NOT NULL REFERENCES public.shadow_seller_attributions_v1(id) ON DELETE RESTRICT,
 buyer_user_id uuid NOT NULL,
 story_id uuid NOT NULL,
 seller_user_id uuid NOT NULL,
 author_user_id uuid NOT NULL,
 currency text NOT NULL,
 original_amount numeric(24,4) NOT NULL,
 paid_amount numeric(24,4) NOT NULL,
 original_author_amount numeric(24,8) NOT NULL,
 commission_bps integer NOT NULL DEFAULT 1000 CHECK (commission_bps=1000),
 commission_amount numeric(24,8) GENERATED ALWAYS AS (paid_amount*0.10) STORED,
 net_author_amount numeric(24,8) GENERATED ALWAYS AS (original_author_amount-paid_amount*0.10) STORED,
 purchased_at timestamptz NOT NULL CHECK (isfinite(purchased_at)),
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT shadow_seller_commission_source_once_v1 UNIQUE(sale_kind,source_key),
 CHECK (buyer_user_id<>seller_user_id),
 CHECK ((sale_kind='episode' AND currency='DIAMOND') OR (sale_kind='pdf' AND currency='USD')),
 CHECK (original_amount>0 AND original_amount<'Infinity'::numeric AND paid_amount>0 AND paid_amount<=original_amount),
 CHECK (original_author_amount>=paid_amount*0.10 AND original_author_amount<=paid_amount),
 CHECK (currency<>'USD' OR (original_amount=round(original_amount,2) AND paid_amount=round(paid_amount,2)))
);
CREATE INDEX IF NOT EXISTS shadow_seller_commissions_seller_page_v1 ON public.shadow_seller_commissions_v1(seller_user_id,purchased_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS shadow_seller_commissions_attr_v1 ON public.shadow_seller_commissions_v1(attribution_id);
ALTER TABLE public.shadow_seller_commissions_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_commissions_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_commissions_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.shadow_seller_commissions_v1 TO service_role;
COMMENT ON TABLE public.shadow_seller_commissions_v1 IS 'Native currency journal only; no writer in this batch. Unique source within sale kind. Future trusted atomic integration must verify matching attribution identity, current author, funding, canonical payment, referral exclusion and wallet conversion before insert. USD is not diamonds.';
COMMIT;
