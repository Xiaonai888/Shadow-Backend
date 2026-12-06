-- STAGING ONLY. No existing table alterations, no payment/provider calls,
-- no service-role grants, no activation. This is an unmounted candidate.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_seller_pdf_checkout_snapshot_v1 (
 order_id uuid PRIMARY KEY,
 item_id uuid NOT NULL UNIQUE,
 product_id uuid NOT NULL,
 story_id uuid NOT NULL,
 buyer_id uuid NOT NULL,
 author_user_id uuid NOT NULL,
 author_page_id uuid NOT NULL,
 provider_order_ref text NOT NULL UNIQUE,
 original_usd numeric(12,2) NOT NULL,
 paid_usd numeric(12,2) NOT NULL,
 author_usd numeric(12,2) NOT NULL,
 platform_usd numeric(12,2) NOT NULL,
 usd_per_diamond numeric(24,12) NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(buyer_id<>author_user_id),
 CHECK(original_usd>=paid_usd AND paid_usd>0 AND paid_usd*2>original_usd),
 CHECK(paid_usd*0.10=round(paid_usd*0.10,2)),
 CHECK(author_usd>=paid_usd*0.10 AND platform_usd>=0 AND author_usd+platform_usd=paid_usd),
 CHECK(usd_per_diamond>0 AND usd_per_diamond<'Infinity'::numeric)
);
ALTER TABLE public.shadow_seller_pdf_checkout_snapshot_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_pdf_checkout_snapshot_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_pdf_checkout_snapshot_v1 FROM PUBLIC,anon,authenticated,service_role;
-- Called only by a future trusted checkout transaction BEFORE exposing payment.
-- Single direct ABA PayWay PDF orders are the staging scope. Do not call on an
-- already-issued production QR. NULL means not eligible, not a failed payment.
CREATE OR REPLACE FUNCTION public.shadow_seller_pdf_snapshot_aba_v1(p_order uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE o public.author_store_orders%ROWTYPE; i public.author_store_order_items%ROWTYPE;
 p public.author_store_products%ROWTYPE; l public.shadow_seller_pdf_story_links_v1%ROWTYPE;
 policy public.shadow_seller_policy_v1%ROWTYPE; v_rate numeric; v_attribution jsonb;
BEGIN
 IF current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'SELLER_PDF_STAGING_ONLY'; END IF;
 SELECT * INTO policy FROM public.shadow_seller_policy_v1 WHERE id=1 FOR SHARE;
 IF NOT FOUND OR policy.enabled IS DISTINCT FROM true OR policy.author_eligibility_mode<>'automatic' OR policy.seller_discount_eligibility_mode<>'same_as_referral' THEN RETURN NULL; END IF;
 SELECT * INTO o FROM public.author_store_orders WHERE id=p_order FOR UPDATE;
 IF NOT FOUND OR o.status IS DISTINCT FROM 'waiting_payment' OR o.order_status IS DISTINCT FROM 'waiting_payment'
 OR o.payment_status IS DISTINCT FROM 'pending' OR o.paid_at IS NOT NULL OR o.buyer_id IS NULL
 OR o.currency IS DISTINCT FROM 'USD' OR o.order_id IS NULL OR o.order_id !~ '^A[A-Z0-9]{8,19}$'
 OR o.expires_at IS NULL OR o.expires_at<=clock_timestamp() OR coalesce(o.delivery_fee,0)<>0 OR coalesce(o.delivery_fee_usd,0)<>0
 OR coalesce(o.request_payload->>'payment_method','') NOT IN ('','aba','aba_payway')
 OR coalesce(o.aba_payload->>'mode','')='shared_aba_payment_link'
 OR o.request_payload ? 'binance_purchase_id' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM public.shadow_seller_pdf_checkout_snapshot_v1 WHERE order_id=o.id) THEN RAISE EXCEPTION 'SELLER_PDF_SNAPSHOT_EXISTS'; END IF;
 PERFORM 1 FROM public.author_store_order_items WHERE order_id=o.id ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM public.author_store_order_items WHERE order_id=o.id)<>1 THEN RETURN NULL; END IF;
 SELECT * INTO STRICT i FROM public.author_store_order_items WHERE order_id=o.id;
 IF i.product_type<>'pdf' OR i.quantity<>1 OR i.product_id IS NULL OR i.total_price<=0 OR i.unit_price<>i.total_price
 OR i.author_income_usd IS NULL OR i.platform_fee_usd IS NULL OR i.author_income_usd<0 OR i.platform_fee_usd<0
 OR i.author_income_usd+i.platform_fee_usd<>i.total_price
 OR i.author_income_usd<>round(i.author_income_usd,2) OR i.platform_fee_usd<>round(i.platform_fee_usd,2)
 OR o.total_usd IS DISTINCT FROM i.total_price OR o.total_amount IS DISTINCT FROM i.total_price
 OR o.product_subtotal_usd IS DISTINCT FROM i.total_price OR o.subtotal_usd IS DISTINCT FROM i.total_price
 OR o.author_income_usd IS DISTINCT FROM i.author_income_usd OR o.platform_fee_usd IS DISTINCT FROM i.platform_fee_usd THEN RETURN NULL; END IF;
 v_attribution:=o.request_payload->'checkout_attribution';
 IF jsonb_typeof(v_attribution->'items') IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 IF jsonb_array_length(v_attribution->'items')<>1 OR v_attribution->>'source' IS DISTINCT FROM 'author_store'
 OR v_attribution->'items'->0->>'source' IS DISTINCT FROM 'author_store'
 OR v_attribution->'items'->0->>'product_id' IS DISTINCT FROM i.product_id::text
 OR v_attribution->'items'->0->>'product_type' IS DISTINCT FROM 'pdf'
 OR v_attribution->'items'->0->'unit_price_usd' IS DISTINCT FROM to_jsonb(i.total_price) THEN RETURN NULL; END IF;
 SELECT * INTO l FROM public.shadow_seller_pdf_story_links_v1 WHERE product_id=i.product_id AND enabled FOR SHARE;
 IF NOT FOUND OR l.author_page_id<>o.author_page_id OR l.author_user_id=o.buyer_id THEN RETURN NULL; END IF;
 IF public.shadow_seller_resolve_pdf_product_v1(l.story_id,o.buyer_id) IS DISTINCT FROM i.product_id THEN RETURN NULL; END IF;
 SELECT * INTO p FROM public.author_store_products WHERE id=i.product_id FOR SHARE;
 IF NOT FOUND OR p.product_type<>'pdf' OR p.status<>'active' OR p.user_id<>l.author_user_id OR p.author_page_id<>l.author_page_id
 OR p.original_price IS NULL OR p.original_price<=0 OR coalesce(p.sale_price,0)<0
 OR coalesce(nullif(p.sale_price,0),p.original_price)<>i.total_price OR i.total_price>p.original_price
 OR i.total_price*2<=p.original_price OR i.author_income_usd<i.total_price*0.10 THEN RETURN NULL; END IF;
 -- Existing author payout rounds each order to cents. Never silently underpay
 -- or over-credit fractional-cent commissions; separate policy/cutover required.
 IF i.total_price*0.10<>round(i.total_price*0.10,2) THEN RAISE EXCEPTION 'SELLER_PDF_FRACTIONAL_CENT_POLICY_REQUIRED'; END IF;
 IF EXISTS(SELECT 1 FROM public.author_store_reader_downloads d WHERE d.buyer_id=o.buyer_id AND d.product_id=i.product_id) THEN RETURN NULL; END IF;
 SELECT diamond_to_usd_rate INTO v_rate FROM public.author_revenue_settings WHERE id=1 FOR SHARE;
 IF v_rate IS NULL OR v_rate<=0 OR v_rate>='Infinity'::numeric THEN RAISE EXCEPTION 'SELLER_PDF_RATE_INVALID'; END IF;
 INSERT INTO public.shadow_seller_pdf_checkout_snapshot_v1(order_id,item_id,product_id,story_id,buyer_id,author_user_id,author_page_id,provider_order_ref,original_usd,paid_usd,author_usd,platform_usd,usd_per_diamond)
 VALUES(o.id,i.id,i.product_id,l.story_id,o.buyer_id,l.author_user_id,l.author_page_id,o.order_id,p.original_price,i.total_price,i.author_income_usd,i.platform_fee_usd,v_rate);
 RETURN o.id;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_pdf_snapshot_aba_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
