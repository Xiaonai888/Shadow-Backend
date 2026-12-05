-- Batch 04 / 17. Reversal journal foundation only. No refunds are executed.
-- Future atomic adapter locks original commission, validates cumulative native
-- refund AND original wallet conversion/credit; debt recovery must be explicit.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_seller_commission_reversals_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 commission_id uuid NOT NULL REFERENCES public.shadow_seller_commissions_v1(id) ON DELETE RESTRICT,
 refund_source_key text NOT NULL CONSTRAINT shadow_seller_refund_source_once_v1 UNIQUE CHECK (char_length(refund_source_key) BETWEEN 1 AND 250 AND refund_source_key=btrim(refund_source_key)),
 refunded_paid_amount numeric(24,4) NOT NULL CHECK (refunded_paid_amount>0 AND refunded_paid_amount<'Infinity'::numeric),
 reversed_commission_amount numeric(24,8) GENERATED ALWAYS AS (refunded_paid_amount*0.10) STORED,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shadow_seller_commission_reversals_event_v1 ON public.shadow_seller_commission_reversals_v1(commission_id);
ALTER TABLE public.shadow_seller_commission_reversals_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_commission_reversals_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_commission_reversals_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.shadow_seller_commission_reversals_v1 TO service_role;
COMMENT ON TABLE public.shadow_seller_commission_reversals_v1 IS 'Native-unit refund evidence only. No writer in this batch. Future canonical adapter must ensure cumulative refunds <= original paid and commission, unique source namespace, author reconciliation and wallet recovery; never silently discard debt.';
COMMIT;
