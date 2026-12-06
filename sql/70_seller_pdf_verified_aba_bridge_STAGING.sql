-- Isolated staging ONLY. Requires SQL 64-69 installed; not a production migration.
-- The only caller is a trusted server AFTER a successful PayWay status check.
-- No activation of seller policy, no historical backfill, no grant of PDF access.
BEGIN;
DO $install$
BEGIN
 IF current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN
  RAISE NOTICE 'SKIPPED_STAGING_ONLY: no table, function or grant changes applied';
  RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled)
 OR to_regprocedure('public.shadow_seller_pdf_settle_aba_v2(uuid,text,numeric,text,timestamptz)') IS NULL THEN
  RAISE EXCEPTION 'SELLER_PDF_BRIDGE_PREREQUISITES';
 END IF;
CREATE TABLE IF NOT EXISTS public.shadow_seller_pdf_aba_claims_v2 (
 order_id uuid PRIMARY KEY REFERENCES public.shadow_seller_pdf_checkout_snapshot_v1(order_id) ON DELETE RESTRICT,
 outcome text NOT NULL CHECK(outcome IN ('seller','none')),
 verified_at timestamptz NOT NULL
);
ALTER TABLE public.shadow_seller_pdf_aba_claims_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_pdf_aba_claims_v2 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_pdf_aba_claims_v2 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.shadow_seller_pdf_claim_verified_aba_v2(p_order uuid,p_ref text,p_paid numeric,p_currency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE o public.author_store_orders%ROWTYPE; s public.shadow_seller_pdf_checkout_snapshot_v1%ROWTYPE;
 a public.shadow_seller_pdf_aba_claims_v2%ROWTYPE; q jsonb; v_now timestamptz;
BEGIN
 IF p_order IS NULL THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_REQUIRED'; END IF;
 -- Match the core's lock ordering: policy before order, snapshot and item.
 PERFORM 1 FROM public.shadow_seller_policy_v1 WHERE id=1 FOR SHARE;
 SELECT * INTO o FROM public.author_store_orders WHERE id=p_order FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_NOT_FOUND'; END IF;
 SELECT * INTO s FROM public.shadow_seller_pdf_checkout_snapshot_v1 WHERE order_id=p_order FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('orderId',p_order,'state','legacy'); END IF;
 IF s.funding_source IS NULL OR p_ref IS DISTINCT FROM s.provider_order_ref OR p_paid IS DISTINCT FROM s.paid_usd
 OR p_currency IS DISTINCT FROM 'USD' OR o.order_id IS DISTINCT FROM s.provider_order_ref
 OR o.total_usd IS DISTINCT FROM s.paid_usd OR o.currency IS DISTINCT FROM 'USD'
 OR o.buyer_id IS DISTINCT FROM s.buyer_id OR o.author_page_id IS DISTINCT FROM s.author_page_id THEN
  RAISE EXCEPTION 'SELLER_PDF_VERIFICATION_MISMATCH'; END IF;
 SELECT * INTO a FROM public.shadow_seller_pdf_aba_claims_v2 WHERE order_id=p_order;
 IF FOUND THEN
  IF o.payment_status IS DISTINCT FROM 'paid' OR o.status NOT IN ('under_review','confirmed','preparing','shipped','completed') THEN RAISE EXCEPTION 'SELLER_PDF_CLAIM_REPLAY_MISMATCH'; END IF;
  IF (a.outcome='seller') IS DISTINCT FROM EXISTS(SELECT 1 FROM public.shadow_seller_pdf_order_allocations_v1 x WHERE x.order_id=p_order) THEN RAISE EXCEPTION 'SELLER_PDF_CLAIM_REPLAY_MISMATCH'; END IF;
  RETURN jsonb_build_object('orderId',p_order,'state','claimed','allocation',a.outcome,'replay',true);
 END IF;
 IF o.payment_status IS DISTINCT FROM 'pending' OR o.status IS DISTINCT FROM 'waiting_payment' THEN RAISE EXCEPTION 'SELLER_PDF_LEGACY_PAID_REVIEW_REQUIRED'; END IF;
 -- Staging gate is scoped to this transaction. This function must never be
 -- installed in production; it makes the private staged core callable by service_role.
 PERFORM set_config('shadow.seller_pdf_staging','on',true);
 PERFORM set_config('shadow.seller_funding_staging','on',true);
 v_now:=clock_timestamp();
 q:=public.shadow_seller_pdf_settle_aba_v2(p_order,p_ref,p_paid,p_currency,v_now);
 IF q->>'orderId' IS DISTINCT FROM p_order::text OR q->>'allocation' IS NULL OR q->>'allocation' NOT IN ('seller','none') OR q->'replay' IS DISTINCT FROM 'false'::jsonb THEN
  RAISE EXCEPTION 'SELLER_PDF_INVALID_CORE_RESULT'; END IF;
 IF q->>'allocation'='none' THEN
  -- No eligible seller: still complete the verified paid transition atomically.
  UPDATE public.author_store_orders SET status='under_review',order_status='under_review',payment_status='paid',paid_at=v_now,updated_at=v_now
   WHERE id=p_order AND payment_status='pending' AND status='waiting_payment';
  IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_CHANGED'; END IF;
 END IF;
 INSERT INTO public.shadow_seller_pdf_aba_claims_v2(order_id,outcome,verified_at) VALUES(p_order,q->>'allocation',v_now);
 RETURN jsonb_build_object('orderId',p_order,'state','claimed','allocation',q->>'allocation','replay',false);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_pdf_claim_verified_aba_v2(uuid,text,numeric,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_pdf_claim_verified_aba_v2(uuid,text,numeric,text) TO service_role;
END;
$install$;
COMMIT;

SELECT 'SQL 70' AS item,
 CASE WHEN current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on'
 THEN 'SKIPPED_STAGING_ONLY'
 WHEN to_regclass('public.shadow_seller_pdf_aba_claims_v2') IS NOT NULL
 AND to_regprocedure('public.shadow_seller_pdf_claim_verified_aba_v2(uuid,text,numeric,text)') IS NOT NULL
 THEN 'INSTALLED_STAGING'
 ELSE 'REVIEW' END AS status;
