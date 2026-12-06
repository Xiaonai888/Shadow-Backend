-- STAGING ONLY, private candidate. No route or trigger on existing order tables.
-- A future trusted PayWay server verifier MUST independently authenticate the
-- payment, amount, currency and order reference before invoking this function.
-- Never call from a callback body, browser, historical paid order, or manual SQL
-- against production. Does not grant PDF access; existing recovery must do so.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_seller_pdf_order_allocations_v1 (
 order_id uuid PRIMARY KEY REFERENCES public.shadow_seller_pdf_checkout_snapshot_v1(order_id) ON DELETE RESTRICT,
 commission_id uuid NOT NULL UNIQUE REFERENCES public.shadow_seller_commissions_v1(id) ON DELETE RESTRICT,
 original_author_usd numeric(12,2) NOT NULL,
 final_author_usd numeric(12,2) NOT NULL,
 commission_usd numeric(12,2) NOT NULL,
 verified_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(commission_usd>0 AND final_author_usd>=0 AND original_author_usd=final_author_usd+commission_usd)
);
ALTER TABLE public.shadow_seller_pdf_order_allocations_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_pdf_order_allocations_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_pdf_order_allocations_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.shadow_seller_pdf_settle_aba_v1(p_order uuid,p_verified_ref text,p_verified_usd numeric,p_verified_currency text,p_verified_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE o public.author_store_orders%ROWTYPE; i public.author_store_order_items%ROWTYPE;
 s public.shadow_seller_pdf_checkout_snapshot_v1%ROWTYPE; a public.shadow_seller_pdf_order_allocations_v1%ROWTYPE;
 p public.shadow_seller_policy_v1%ROWTYPE; q record; c public.shadow_seller_commissions_v1%ROWTYPE;
 v_key text; v_final numeric; v_items jsonb;
BEGIN
 IF current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'SELLER_PDF_STAGING_ONLY'; END IF;
 SELECT * INTO p FROM public.shadow_seller_policy_v1 WHERE id=1 FOR SHARE;
 IF NOT FOUND OR p.enabled IS DISTINCT FROM true OR p.author_eligibility_mode<>'automatic' OR p.seller_discount_eligibility_mode<>'same_as_referral' THEN RAISE EXCEPTION 'SELLER_PDF_POLICY_NOT_READY'; END IF;
 SELECT * INTO o FROM public.author_store_orders WHERE id=p_order FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_NOT_FOUND'; END IF;
 SELECT * INTO s FROM public.shadow_seller_pdf_checkout_snapshot_v1 WHERE order_id=p_order FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_PDF_SNAPSHOT_REQUIRED'; END IF;
 IF p_verified_ref IS DISTINCT FROM s.provider_order_ref OR p_verified_usd IS DISTINCT FROM s.paid_usd OR p_verified_currency IS DISTINCT FROM 'USD'
 OR p_verified_at IS NULL OR NOT isfinite(p_verified_at) OR p_verified_at<s.created_at OR p_verified_at>clock_timestamp()
 OR o.order_id IS DISTINCT FROM s.provider_order_ref OR o.buyer_id IS DISTINCT FROM s.buyer_id OR o.author_page_id IS DISTINCT FROM s.author_page_id OR o.currency IS DISTINCT FROM 'USD'
 OR o.total_usd IS DISTINCT FROM s.paid_usd OR o.total_amount IS DISTINCT FROM s.paid_usd
 OR o.product_subtotal_usd IS DISTINCT FROM s.paid_usd OR o.platform_fee_usd IS DISTINCT FROM s.platform_usd
 OR coalesce(o.delivery_fee,0)<>0 OR coalesce(o.delivery_fee_usd,0)<>0 THEN RAISE EXCEPTION 'SELLER_PDF_VERIFICATION_MISMATCH'; END IF;
 PERFORM 1 FROM public.author_store_order_items WHERE order_id=p_order ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM public.author_store_order_items WHERE order_id=p_order)<>1 THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_CHANGED'; END IF;
 SELECT * INTO STRICT i FROM public.author_store_order_items WHERE order_id=p_order;
 IF i.id<>s.item_id OR i.product_id IS DISTINCT FROM s.product_id OR i.product_type<>'pdf' OR i.quantity<>1 OR i.total_price<>s.paid_usd OR i.unit_price<>s.paid_usd OR i.platform_fee_usd IS DISTINCT FROM s.platform_usd THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_CHANGED'; END IF;
 v_key:='pdf:item:'||s.item_id::text;
 SELECT * INTO a FROM public.shadow_seller_pdf_order_allocations_v1 WHERE order_id=p_order;
 IF FOUND THEN
  IF o.payment_status IS DISTINCT FROM 'paid' OR o.author_income_usd IS DISTINCT FROM a.final_author_usd OR i.author_income_usd IS DISTINCT FROM a.final_author_usd
  OR NOT EXISTS(SELECT 1 FROM public.shadow_seller_commissions_v1 c0 JOIN public.shadow_seller_wallet_credits_v1 w ON w.commission_id=c0.id
   JOIN public.shadow_referral_ledger_v1 j ON j.user_id=w.seller_user_id AND j.event_kind='commission' AND j.source_key=w.ledger_source_key AND j.balance_delta=w.credited_diamonds AND j.reserved_delta=0
   WHERE c0.id=a.commission_id AND c0.sale_kind='pdf' AND c0.source_key=v_key AND c0.buyer_user_id=s.buyer_id AND c0.story_id=s.story_id AND c0.author_user_id=s.author_user_id AND c0.commission_amount=a.commission_usd) THEN RAISE EXCEPTION 'SELLER_PDF_REPLAY_MISMATCH'; END IF;
  RETURN jsonb_build_object('allocation','seller','replay',true,'orderId',o.id,'commissionUsd',a.commission_usd);
 END IF;
 IF o.status IS DISTINCT FROM 'waiting_payment' OR o.order_status IS DISTINCT FROM 'waiting_payment' OR o.payment_status IS DISTINCT FROM 'pending' OR o.paid_at IS NOT NULL OR o.expires_at IS NULL OR p_verified_at>o.expires_at
 OR o.author_income_usd IS DISTINCT FROM s.author_usd OR i.author_income_usd IS DISTINCT FROM s.author_usd
 OR coalesce(o.request_payload->>'payment_method','') NOT IN ('','aba','aba_payway') OR coalesce(o.aba_payload->>'mode','')='shared_aba_payment_link' OR o.request_payload ? 'binance_purchase_id'
 OR EXISTS(SELECT 1 FROM public.author_store_reader_downloads d WHERE d.buyer_id=s.buyer_id AND d.product_id=s.product_id)
 THEN RAISE EXCEPTION 'SELLER_PDF_CANONICAL_STATE_CHANGED'; END IF;
 IF public.shadow_seller_resolve_pdf_product_v1(s.story_id,s.buyer_id) IS DISTINCT FROM s.product_id THEN RAISE EXCEPTION 'SELLER_PDF_MAPPING_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM public.shadow_seller_commissions_v1 x WHERE x.sale_kind='pdf' AND x.source_key=v_key) THEN RAISE EXCEPTION 'SELLER_PDF_ORPHAN_COMMISSION'; END IF;
 -- Pre-resolve to reject author self-promotion and inactive recipients BEFORE any credit.
 SELECT * INTO STRICT q FROM public.shadow_seller_resolve_commission_v1('pdf',v_key,s.buyer_id,s.story_id,s.author_user_id,s.original_usd,s.paid_usd,s.author_usd,p_verified_at,false,true);
 IF q.allocation='none' OR q.recipient_user_id=s.author_user_id THEN RETURN jsonb_build_object('allocation','none','replay',false,'orderId',o.id); END IF;
 IF q.allocation IS DISTINCT FROM 'seller' OR q.recipient_user_id IS NULL OR q.recipient_user_id=s.buyer_id OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=q.recipient_user_id AND u.is_active IS TRUE) THEN RAISE EXCEPTION 'SELLER_PDF_INVALID_RECIPIENT'; END IF;
 -- No sub-cent debit is representable in existing per-order payout arithmetic.
 IF s.paid_usd*0.10<>round(s.paid_usd*0.10,2) THEN RAISE EXCEPTION 'SELLER_PDF_FRACTIONAL_CENT_POLICY_REQUIRED'; END IF;
 SELECT * INTO STRICT q FROM public.shadow_seller_settle_commission_v1('pdf',v_key,s.buyer_id,s.story_id,s.author_user_id,s.original_usd,s.paid_usd,s.author_usd,p_verified_at,false,true,s.usd_per_diamond,'author_revenue_settings:checkout_snapshot');
 IF q.allocation IS DISTINCT FROM 'seller' OR q.new_allocation IS DISTINCT FROM true OR q.native_commission IS DISTINCT FROM s.paid_usd*0.10 OR q.wallet_diamonds IS DISTINCT FROM public.shadow_seller_wallet_quote_v1('USD',q.native_commission,s.usd_per_diamond) OR q.recipient_user_id IS NULL OR q.recipient_user_id IN (s.author_user_id,s.buyer_id) THEN RAISE EXCEPTION 'SELLER_PDF_ALLOCATION_MISMATCH'; END IF;
 SELECT * INTO STRICT c FROM public.shadow_seller_commissions_v1 x WHERE x.sale_kind='pdf' AND x.source_key=v_key;
 v_final:=s.author_usd-q.native_commission;
 IF v_final<0 OR v_final<>round(v_final,2) THEN RAISE EXCEPTION 'SELLER_PDF_AUTHOR_DEBIT_INVALID'; END IF;
 -- Update the legacy JSON item snapshot as well as canonical relational item.
 IF jsonb_typeof(o.items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_SNAPSHOT_INVALID'; END IF;
 IF jsonb_array_length(o.items)<>1 OR o.items->0->>'product_id' IS DISTINCT FROM s.product_id::text THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_SNAPSHOT_INVALID'; END IF;
 v_items:=jsonb_set(o.items,ARRAY['0','author_income_usd'],to_jsonb(v_final),true);
 UPDATE public.author_store_order_items SET author_income_usd=v_final WHERE id=i.id;
 UPDATE public.author_store_orders SET author_income_usd=v_final,items=v_items,payment_status='paid',status='under_review',order_status='under_review',paid_at=p_verified_at,updated_at=clock_timestamp() WHERE id=o.id;
 INSERT INTO public.shadow_seller_pdf_order_allocations_v1(order_id,commission_id,original_author_usd,final_author_usd,commission_usd,verified_at) VALUES(o.id,c.id,s.author_usd,v_final,q.native_commission,p_verified_at);
 -- This is the only successful paid transition in the candidate. Ledger,
 -- author debit and payment state all roll back if any statement fails.
 RETURN jsonb_build_object('allocation','seller','replay',false,'orderId',o.id,'commissionUsd',q.native_commission,'walletDiamonds',q.wallet_diamonds);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_pdf_settle_aba_v1(uuid,text,numeric,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
