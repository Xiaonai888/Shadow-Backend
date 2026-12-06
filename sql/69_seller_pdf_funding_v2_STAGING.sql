-- Batch 52. STAGING ONLY, single migration; supersedes the candidate V1
-- checkout/settlement functions without replacing SQL 64/65/67/68.
-- Requires 64,65,67,68 installed in isolated staging, both existing session gates,
-- and seller policy disabled during installation. No service_role grant, trigger,
-- history backfill, provider call, or production activation. Legacy V1 rows remain.
-- Candidate scope: direct single-PDF ABA order with exact cent-compatible debit.
-- No entitlement grant, payment callback wiring, Binance/manual/refund or payout
-- precision cutover here. Ordinary PDF sales must continue via existing paths.
BEGIN;
DO $install$
DECLARE old_constraint record; n integer;
BEGIN
 IF current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN
  RAISE NOTICE 'SKIPPED_STAGING_ONLY'; RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled) THEN RAISE EXCEPTION 'SELLER_POLICY_MUST_BE_DISABLED'; END IF;
 IF to_regprocedure('public.shadow_seller_funding_quote_v2(text,numeric,numeric,numeric,numeric,numeric,numeric)') IS NULL
 OR to_regclass('public.shadow_seller_pdf_checkout_snapshot_v1') IS NULL
 OR to_regclass('public.shadow_seller_pdf_order_allocations_v1') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.shadow_seller_commissions_v1') AND attname='net_platform_amount' AND attnum>0 AND NOT attisdropped)
 THEN RAISE EXCEPTION 'SELLER_PDF_FUNDING_V2_PREREQUISITES'; END IF;
 ALTER TABLE public.shadow_seller_pdf_checkout_snapshot_v1
 ADD COLUMN IF NOT EXISTS stage_share_percent numeric,
 ADD COLUMN IF NOT EXISTS author_share_percent numeric,
 ADD COLUMN IF NOT EXISTS funding_source text;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.shadow_seller_pdf_checkout_snapshot_v1'::regclass AND conname='shadow_seller_pdf_snapshot_funding_v2') THEN
 ALTER TABLE public.shadow_seller_pdf_checkout_snapshot_v1 ADD CONSTRAINT shadow_seller_pdf_snapshot_funding_v2 CHECK (
 (funding_source IS NULL AND stage_share_percent IS NULL AND author_share_percent IS NULL)
 OR (funding_source IS NOT NULL AND stage_share_percent IS NOT NULL AND author_share_percent IS NOT NULL
 AND stage_share_percent BETWEEN 50 AND 100 AND author_share_percent BETWEEN stage_share_percent AND 100
 AND ((funding_source='platform' AND author_share_percent=50 AND platform_usd>=paid_usd*0.10)
 OR (funding_source='author' AND author_share_percent>50 AND author_usd>=paid_usd*0.10))));
 END IF;
 ALTER TABLE public.shadow_seller_pdf_order_allocations_v1
 ADD COLUMN IF NOT EXISTS original_platform_usd numeric(12,2),
 ADD COLUMN IF NOT EXISTS final_platform_usd numeric(12,2),
 ADD COLUMN IF NOT EXISTS funding_source text;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.shadow_seller_pdf_order_allocations_v1'::regclass AND conname='shadow_seller_pdf_allocation_funding_v2') THEN
 -- Match the V1 three-column check by expression, not assumed auto name.
 SELECT count(*) INTO n FROM pg_constraint WHERE conrelid='public.shadow_seller_pdf_order_allocations_v1'::regclass AND contype='c'
 AND regexp_replace(lower(pg_get_expr(conbin,conrelid)), '[[:space:]()]|::numeric', '', 'g')='commission_usd>0andfinal_author_usd>=0andoriginal_author_usd=final_author_usd+commission_usd';
 IF n<>1 THEN RAISE EXCEPTION 'SELLER_PDF_LEGACY_CONSTRAINT_REVIEW'; END IF;
 SELECT conname INTO STRICT old_constraint FROM pg_constraint WHERE conrelid='public.shadow_seller_pdf_order_allocations_v1'::regclass AND contype='c'
 AND regexp_replace(lower(pg_get_expr(conbin,conrelid)), '[[:space:]()]|::numeric', '', 'g')='commission_usd>0andfinal_author_usd>=0andoriginal_author_usd=final_author_usd+commission_usd';
 ALTER TABLE public.shadow_seller_pdf_order_allocations_v1 ADD CONSTRAINT shadow_seller_pdf_allocation_funding_v2 CHECK (
 commission_usd>0 AND final_author_usd>=0 AND (
 (funding_source IS NULL AND original_platform_usd IS NULL AND final_platform_usd IS NULL AND original_author_usd=final_author_usd+commission_usd)
 OR (funding_source IS NOT NULL AND original_platform_usd IS NOT NULL AND final_platform_usd IS NOT NULL AND original_platform_usd>=0 AND final_platform_usd>=0 AND
 ((funding_source='author' AND original_author_usd=final_author_usd+commission_usd AND original_platform_usd=final_platform_usd)
 OR (funding_source='platform' AND original_author_usd=final_author_usd AND original_platform_usd=final_platform_usd+commission_usd)))));
 EXECUTE format('ALTER TABLE public.shadow_seller_pdf_order_allocations_v1 DROP CONSTRAINT %I RESTRICT',old_constraint.conname);
 END IF;
-- Only the trusted future checkout server supplies purchase-time Stage/share;
-- no HTTP/client-provided values. Keep internal, no executable API endpoint.
CREATE OR REPLACE FUNCTION public.shadow_seller_pdf_snapshot_aba_v2(p_order uuid,p_stage numeric,p_share numeric)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE o public.author_store_orders%ROWTYPE; i public.author_store_order_items%ROWTYPE;
 p public.author_store_products%ROWTYPE; l public.shadow_seller_pdf_story_links_v1%ROWTYPE;
 policy public.shadow_seller_policy_v1%ROWTYPE; v_rate numeric; v_attribution jsonb; f record;
BEGIN
 IF current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on' OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'SELLER_PDF_STAGING_ONLY'; END IF;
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
 IF i.product_type IS DISTINCT FROM 'pdf' OR i.quantity IS DISTINCT FROM 1 OR i.product_id IS NULL OR i.total_price<=0 OR i.unit_price<>i.total_price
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
 -- p_stage/p_share must come from the trusted canonical server share decision
 -- at checkout, not request JSON, a seller, or a PDF fee ratio. No API grant.
 SELECT * INTO STRICT f FROM public.shadow_seller_funding_quote_v2('pdf',p.original_price,i.total_price,i.author_income_usd,i.platform_fee_usd,p_stage,p_share);
 IF f.reason='funding_insufficient' THEN RAISE EXCEPTION 'SELLER_PDF_FUNDING_INSUFFICIENT_REVIEW'; END IF;
 IF f.funding_source='none' THEN RETURN NULL; END IF;
 -- Staging must surface unsupported eligible orders, never silently omit
 -- the commission or round it. Do not mount this function in production.
 IF f.commission<>round(f.commission,2) THEN RAISE EXCEPTION 'SELLER_PDF_FRACTIONAL_CENT_POLICY_REQUIRED'; END IF;
 IF EXISTS(SELECT 1 FROM public.author_store_reader_downloads d WHERE d.buyer_id=o.buyer_id AND d.product_id=i.product_id) THEN RETURN NULL; END IF;
 SELECT diamond_to_usd_rate INTO v_rate FROM public.author_revenue_settings WHERE id=1 FOR SHARE;
 IF v_rate IS NULL OR v_rate<=0 OR v_rate>='Infinity'::numeric THEN RAISE EXCEPTION 'SELLER_PDF_RATE_INVALID'; END IF;
 INSERT INTO public.shadow_seller_pdf_checkout_snapshot_v1(order_id,item_id,product_id,story_id,buyer_id,author_user_id,author_page_id,provider_order_ref,original_usd,paid_usd,author_usd,platform_usd,usd_per_diamond,stage_share_percent,author_share_percent,funding_source)
 VALUES(o.id,i.id,i.product_id,l.story_id,o.buyer_id,l.author_user_id,l.author_page_id,o.order_id,p.original_price,i.total_price,i.author_income_usd,i.platform_fee_usd,v_rate,p_stage,p_share,f.funding_source);
 RETURN o.id;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_pdf_snapshot_aba_v2(uuid,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.shadow_seller_pdf_settle_aba_v2(p_order uuid,p_verified_ref text,p_verified_usd numeric,p_verified_currency text,p_verified_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE o public.author_store_orders%ROWTYPE; i public.author_store_order_items%ROWTYPE;
 s public.shadow_seller_pdf_checkout_snapshot_v1%ROWTYPE; a public.shadow_seller_pdf_order_allocations_v1%ROWTYPE;
 p public.shadow_seller_policy_v1%ROWTYPE; q record; f record; c public.shadow_seller_commissions_v1%ROWTYPE;
 v_key text; v_items jsonb;
BEGIN
 IF current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on' OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN RAISE EXCEPTION 'SELLER_PDF_STAGING_ONLY'; END IF;
 SELECT * INTO p FROM public.shadow_seller_policy_v1 WHERE id=1 FOR SHARE;
 IF NOT FOUND OR p.enabled IS DISTINCT FROM true OR p.author_eligibility_mode<>'automatic' OR p.seller_discount_eligibility_mode<>'same_as_referral' THEN RAISE EXCEPTION 'SELLER_PDF_POLICY_NOT_READY'; END IF;
 SELECT * INTO o FROM public.author_store_orders WHERE id=p_order FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_NOT_FOUND'; END IF;
 SELECT * INTO s FROM public.shadow_seller_pdf_checkout_snapshot_v1 WHERE order_id=p_order FOR UPDATE;
 IF NOT FOUND OR s.funding_source IS NULL THEN RAISE EXCEPTION 'SELLER_PDF_V2_SNAPSHOT_REQUIRED'; END IF;
 SELECT * INTO STRICT f FROM public.shadow_seller_funding_quote_v2('pdf',s.original_usd,s.paid_usd,s.author_usd,s.platform_usd,s.stage_share_percent,s.author_share_percent);
 IF f.funding_source IS DISTINCT FROM s.funding_source OR f.funding_source='none' OR f.commission<>round(f.commission,2) THEN RAISE EXCEPTION 'SELLER_PDF_FUNDING_SNAPSHOT_INVALID'; END IF;
 IF p_verified_ref IS DISTINCT FROM s.provider_order_ref OR p_verified_usd IS DISTINCT FROM s.paid_usd OR p_verified_currency IS DISTINCT FROM 'USD'
 OR p_verified_at IS NULL OR NOT isfinite(p_verified_at) OR p_verified_at<s.created_at OR p_verified_at>clock_timestamp()
 OR o.order_id IS DISTINCT FROM s.provider_order_ref OR o.buyer_id IS DISTINCT FROM s.buyer_id OR o.author_page_id IS DISTINCT FROM s.author_page_id OR o.currency IS DISTINCT FROM 'USD'
 OR o.total_usd IS DISTINCT FROM s.paid_usd OR o.total_amount IS DISTINCT FROM s.paid_usd
 OR o.product_subtotal_usd IS DISTINCT FROM s.paid_usd
 OR coalesce(o.delivery_fee,0)<>0 OR coalesce(o.delivery_fee_usd,0)<>0 THEN RAISE EXCEPTION 'SELLER_PDF_VERIFICATION_MISMATCH'; END IF;
 PERFORM 1 FROM public.author_store_order_items WHERE order_id=p_order ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM public.author_store_order_items WHERE order_id=p_order)<>1 THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_CHANGED'; END IF;
 SELECT * INTO STRICT i FROM public.author_store_order_items WHERE order_id=p_order;
 IF i.id IS DISTINCT FROM s.item_id OR i.product_id IS DISTINCT FROM s.product_id OR i.product_type IS DISTINCT FROM 'pdf' OR i.quantity IS DISTINCT FROM 1 OR i.total_price IS DISTINCT FROM s.paid_usd OR i.unit_price IS DISTINCT FROM s.paid_usd THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_CHANGED'; END IF;
 v_key:='pdf:item:'||s.item_id::text;
 SELECT * INTO a FROM public.shadow_seller_pdf_order_allocations_v1 WHERE order_id=p_order;
 IF FOUND THEN
  IF a.funding_source IS DISTINCT FROM f.funding_source OR a.original_author_usd IS DISTINCT FROM s.author_usd OR a.original_platform_usd IS DISTINCT FROM s.platform_usd OR a.final_author_usd IS DISTINCT FROM f.author_net OR a.final_platform_usd IS DISTINCT FROM f.platform_net OR a.commission_usd IS DISTINCT FROM f.commission
  OR o.payment_status IS DISTINCT FROM 'paid' OR o.author_income_usd IS DISTINCT FROM a.final_author_usd OR i.author_income_usd IS DISTINCT FROM a.final_author_usd OR o.platform_fee_usd IS DISTINCT FROM a.final_platform_usd OR i.platform_fee_usd IS DISTINCT FROM a.final_platform_usd
  OR NOT EXISTS(SELECT 1 FROM public.shadow_seller_commissions_v1 c0 JOIN public.shadow_seller_wallet_credits_v1 w ON w.commission_id=c0.id
   JOIN public.shadow_referral_ledger_v1 j ON j.user_id=w.seller_user_id AND j.event_kind='commission' AND j.source_key=w.ledger_source_key AND j.balance_delta=w.credited_diamonds AND j.reserved_delta=0
   WHERE c0.id=a.commission_id AND c0.sale_kind='pdf' AND c0.source_key=v_key AND c0.buyer_user_id=s.buyer_id AND c0.story_id=s.story_id AND c0.author_user_id=s.author_user_id AND c0.commission_amount=a.commission_usd AND c0.funding_source=a.funding_source AND c0.original_platform_amount=a.original_platform_usd AND c0.net_platform_amount=a.final_platform_usd AND c0.net_author_amount=a.final_author_usd AND c0.stage_share_percent_at_sale=s.stage_share_percent AND c0.author_share_percent_at_sale=s.author_share_percent) THEN RAISE EXCEPTION 'SELLER_PDF_REPLAY_MISMATCH'; END IF;
  RETURN jsonb_build_object('allocation','seller','replay',true,'orderId',o.id,'commissionUsd',a.commission_usd);
 END IF;
 IF o.status IS DISTINCT FROM 'waiting_payment' OR o.order_status IS DISTINCT FROM 'waiting_payment' OR o.payment_status IS DISTINCT FROM 'pending' OR o.paid_at IS NOT NULL OR o.expires_at IS NULL OR p_verified_at>o.expires_at
 OR o.author_income_usd IS DISTINCT FROM s.author_usd OR i.author_income_usd IS DISTINCT FROM s.author_usd OR o.platform_fee_usd IS DISTINCT FROM s.platform_usd OR i.platform_fee_usd IS DISTINCT FROM s.platform_usd
 OR coalesce(o.request_payload->>'payment_method','') NOT IN ('','aba','aba_payway') OR coalesce(o.aba_payload->>'mode','')='shared_aba_payment_link' OR o.request_payload ? 'binance_purchase_id'
 OR EXISTS(SELECT 1 FROM public.author_store_reader_downloads d WHERE d.buyer_id=s.buyer_id AND d.product_id=s.product_id)
 THEN RAISE EXCEPTION 'SELLER_PDF_CANONICAL_STATE_CHANGED'; END IF;
 IF public.shadow_seller_resolve_pdf_product_v1(s.story_id,s.buyer_id) IS DISTINCT FROM s.product_id THEN RAISE EXCEPTION 'SELLER_PDF_MAPPING_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM public.shadow_seller_commissions_v1 x WHERE x.sale_kind='pdf' AND x.source_key=v_key) THEN RAISE EXCEPTION 'SELLER_PDF_ORPHAN_COMMISSION'; END IF;
 -- Pre-resolve to reject author self-promotion and inactive recipients BEFORE any credit.
 SELECT * INTO STRICT q FROM public.shadow_seller_resolve_commission_v1('pdf',v_key,s.buyer_id,s.story_id,s.author_user_id,s.original_usd,s.paid_usd,s.author_usd,p_verified_at,false,true);
 IF q.allocation='none' OR q.recipient_user_id=s.author_user_id THEN RETURN jsonb_build_object('allocation','none','replay',false,'orderId',o.id); END IF;
 IF q.allocation IS DISTINCT FROM 'seller' OR q.recipient_user_id IS NULL OR q.recipient_user_id=s.buyer_id OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=q.recipient_user_id AND u.is_active IS TRUE) THEN RAISE EXCEPTION 'SELLER_PDF_INVALID_RECIPIENT'; END IF;
 -- The verified V2 quote is cent-compatible before any wallet credit.
 SELECT * INTO STRICT q FROM public.shadow_seller_settle_commission_v1('pdf',v_key,s.buyer_id,s.story_id,s.author_user_id,s.original_usd,s.paid_usd,s.author_usd,p_verified_at,false,true,s.usd_per_diamond,'author_revenue_settings:checkout_snapshot');
 IF q.allocation IS DISTINCT FROM 'seller' OR q.new_allocation IS DISTINCT FROM true OR q.native_commission IS DISTINCT FROM s.paid_usd*0.10 OR q.wallet_diamonds IS DISTINCT FROM public.shadow_seller_wallet_quote_v1('USD',q.native_commission,s.usd_per_diamond) OR q.recipient_user_id IS NULL OR q.recipient_user_id IN (s.author_user_id,s.buyer_id) THEN RAISE EXCEPTION 'SELLER_PDF_ALLOCATION_MISMATCH'; END IF;
 -- Update the funding journal within the same transaction as the existing
 -- atomic wallet credit and the order's original paid transition.
 UPDATE public.shadow_seller_commissions_v1 SET funding_source=f.funding_source,original_platform_amount=s.platform_usd,stage_share_percent_at_sale=s.stage_share_percent,author_share_percent_at_sale=s.author_share_percent
 WHERE sale_kind='pdf' AND source_key=v_key AND original_author_amount=s.author_usd RETURNING * INTO STRICT c;
 IF c.net_author_amount IS DISTINCT FROM f.author_net OR c.net_platform_amount IS DISTINCT FROM f.platform_net OR c.commission_amount IS DISTINCT FROM f.commission THEN RAISE EXCEPTION 'SELLER_PDF_FUNDING_JOURNAL_MISMATCH'; END IF;
 -- Update the legacy JSON item snapshot as well as canonical relational item.
 IF jsonb_typeof(o.items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_SNAPSHOT_INVALID'; END IF;
 IF jsonb_array_length(o.items)<>1 OR o.items->0->>'product_id' IS DISTINCT FROM s.product_id::text THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_SNAPSHOT_INVALID'; END IF;
 v_items:=jsonb_set(jsonb_set(o.items,ARRAY['0','author_income_usd'],to_jsonb(f.author_net),true),ARRAY['0','platform_fee_usd'],to_jsonb(f.platform_net),true);
 UPDATE public.author_store_order_items SET author_income_usd=f.author_net,platform_fee_usd=f.platform_net WHERE id=i.id;
 UPDATE public.author_store_orders SET author_income_usd=f.author_net,platform_fee_usd=f.platform_net,items=v_items,payment_status='paid',status='under_review',order_status='under_review',paid_at=p_verified_at,updated_at=clock_timestamp() WHERE id=o.id;
 INSERT INTO public.shadow_seller_pdf_order_allocations_v1(order_id,commission_id,original_author_usd,final_author_usd,commission_usd,verified_at,original_platform_usd,final_platform_usd,funding_source) VALUES(o.id,c.id,s.author_usd,f.author_net,f.commission,p_verified_at,s.platform_usd,f.platform_net,f.funding_source);
 -- This is the only successful paid transition in the candidate. Ledger,
 -- author debit and payment state all roll back if any statement fails.
 RETURN jsonb_build_object('allocation','seller','replay',false,'orderId',o.id,'commissionUsd',q.native_commission,'walletDiamonds',q.wallet_diamonds,'fundingSource',f.funding_source);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_pdf_settle_aba_v2(uuid,text,numeric,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

END;
$install$;
COMMIT;
SELECT 'SQL 69' AS item,
 CASE WHEN current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN 'SKIPPED_STAGING_ONLY'
 WHEN to_regprocedure('public.shadow_seller_pdf_snapshot_aba_v2(uuid,numeric,numeric)') IS NOT NULL
 AND to_regprocedure('public.shadow_seller_pdf_settle_aba_v2(uuid,text,numeric,text,timestamptz)') IS NOT NULL THEN 'INSTALLED_STAGING'
 ELSE 'REVIEW' END AS status;
