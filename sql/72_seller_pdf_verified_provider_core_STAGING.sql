-- Batch 56. Isolated STAGING ONLY. Private exact settlement for existing
-- verified Binance and manual PDF transactions. Requires SQL 67,68,71 installed.
-- No activation, historical backfill, refund, or provider payment initiation.
BEGIN;
DO $install$
BEGIN
 IF current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN
  RAISE NOTICE 'SKIPPED_STAGING_ONLY'; RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled)
 OR to_regprocedure('public.shadow_seller_pdf_claim_shared_aba_v3(uuid,uuid,text,integer)') IS NULL
 THEN RAISE EXCEPTION 'SELLER_PDF_PROVIDER_PREREQUISITES'; END IF;
 IF (SELECT count(*) FROM pg_attribute a WHERE a.attrelid IN ('public.author_store_orders'::regclass,'public.author_store_order_items'::regclass)
 AND a.attname IN ('author_income_usd','platform_fee_usd') AND a.attnum>0 AND NOT a.attisdropped AND a.atttypid='numeric'::regtype AND a.atttypmod=-1)<>4
 THEN RAISE EXCEPTION 'SELLER_PDF_EXACT_MONEY_COLUMNS_REQUIRED'; END IF;
 CREATE OR REPLACE FUNCTION public.shadow_seller_pdf_apply_verified_provider_v3(p_order uuid,p_paid_at timestamptz)
 RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 DECLARE o public.author_store_orders%ROWTYPE; p public.shadow_seller_policy_v1%ROWTYPE;
 i public.author_store_order_items%ROWTYPE; l public.shadow_seller_pdf_story_links_v1%ROWTYPE;
 c public.shadow_seller_commissions_v1%ROWTYPE; q record;
 v_attribution jsonb; v_share jsonb; v_entry jsonb; v_price jsonb; v_json_item jsonb;
 v_stage numeric; v_author_share numeric; v_rate numeric; v_capture timestamptz;
 v_original numeric; v_paid numeric; v_author numeric; v_platform numeric; v_commission numeric;
 v_author_net numeric; v_platform_net numeric; v_source text; v_key text;
 v_items_count integer; v_count integer:=0; v_subtotal numeric; v_total_author numeric:=0; v_total_platform numeric:=0;
 v_commissions numeric:=0; v_items jsonb; v_now timestamptz;
 BEGIN
  -- Called only within a verified provider transition, never from HTTP.
  SELECT * INTO STRICT p FROM public.shadow_seller_policy_v1 WHERE id=1 FOR SHARE;
  IF NOT p.enabled OR p.author_eligibility_mode<>'automatic' OR p.seller_discount_eligibility_mode<>'same_as_referral' THEN RETURN 0; END IF;
  SELECT * INTO STRICT o FROM public.author_store_orders WHERE id=p_order FOR UPDATE;
  IF o.request_payload->'checkout_attribution'->'seller_funding_snapshot_v3' IS NULL THEN RETURN 0; END IF;
  IF o.request_payload ? 'seller_pdf_accounting_v3' OR o.payment_status IS DISTINCT FROM 'paid' OR o.paid_at IS NULL
   OR o.buyer_id IS NULL OR o.currency IS DISTINCT FROM 'USD' OR o.total_usd IS NULL OR o.total_usd<=0
   OR o.total_usd<>round(o.total_usd,2) OR o.total_usd IS DISTINCT FROM o.total_amount OR o.total_usd IS DISTINCT FROM o.product_subtotal_usd
   OR o.total_usd IS DISTINCT FROM o.subtotal_usd OR coalesce(o.delivery_fee,0)<>0 OR coalesce(o.delivery_fee_usd,0)<>0
   OR p_paid_at IS NULL OR NOT isfinite(p_paid_at) OR p_paid_at>clock_timestamp()
   THEN RAISE EXCEPTION 'SELLER_PDF_PROVIDER_ORDER_MISMATCH'; END IF;
  v_attribution:=o.request_payload->'checkout_attribution'; v_share:=v_attribution->'seller_funding_snapshot_v3';
  IF jsonb_typeof(v_share) IS DISTINCT FROM 'object' OR v_share->'version' IS DISTINCT FROM '3'::jsonb
   OR v_share->>'author_page_id' IS DISTINCT FROM o.author_page_id::text
   OR jsonb_typeof(v_share->'stage_share_percent') IS DISTINCT FROM 'number'
   OR jsonb_typeof(v_share->'author_share_percent') IS DISTINCT FROM 'number'
   OR jsonb_typeof(v_attribution->'items') IS DISTINCT FROM 'array' OR jsonb_typeof(o.items) IS DISTINCT FROM 'array'
   THEN RAISE EXCEPTION 'SELLER_PDF_SHARE_SNAPSHOT_REQUIRED'; END IF;
  v_stage:=(v_share->>'stage_share_percent')::numeric; v_author_share:=(v_share->>'author_share_percent')::numeric;
  v_rate:=(v_share->>'usd_per_diamond')::numeric; v_capture:=(v_share->>'captured_at')::timestamptz;
  IF v_stage IS NULL OR v_stage NOT BETWEEN 0 AND 100 OR v_author_share IS NULL OR v_author_share NOT BETWEEN v_stage AND 100
   OR v_rate IS NULL OR v_rate<=0 OR v_rate>=1000000000000::numeric OR v_rate<>round(v_rate,12)
   OR v_capture IS NULL OR NOT isfinite(v_capture) OR v_capture>o.created_at+interval '5 seconds' OR v_capture<o.created_at-interval '5 minutes'
   OR NOT EXISTS(SELECT 1 FROM public.author_pages ap WHERE ap.id=o.author_page_id AND ap.user_id::text=v_share->>'author_user_id')
   THEN RAISE EXCEPTION 'SELLER_PDF_SHARE_SNAPSHOT_INVALID'; END IF;
  -- Freeze original/discounted price and Stage/Boost at checkout, not today's
  -- product price or fee ratio. The actual provider time is used for attribution.
  PERFORM 1 FROM public.author_store_order_items WHERE order_id=o.id ORDER BY id FOR UPDATE;
  SELECT count(*),sum(total_price) INTO v_items_count,v_subtotal FROM public.author_store_order_items WHERE order_id=o.id;
  IF v_items_count NOT BETWEEN 1 AND 30 OR v_subtotal IS DISTINCT FROM o.total_usd
   OR jsonb_array_length(v_attribution->'items')<>v_items_count OR jsonb_array_length(o.items)<>v_items_count
   OR (SELECT count(DISTINCT product_id) FROM public.author_store_order_items WHERE order_id=o.id)<>v_items_count
   OR EXISTS(SELECT 1 FROM public.author_store_order_items x WHERE x.order_id=o.id AND (x.product_type IS DISTINCT FROM 'pdf'
    OR x.quantity IS DISTINCT FROM 1 OR x.unit_price IS DISTINCT FROM x.total_price OR x.total_price<=0 OR x.author_income_usd IS NULL OR x.platform_fee_usd IS NULL
    OR x.author_income_usd<0 OR x.platform_fee_usd<0 OR x.author_income_usd<>round(x.author_income_usd,2) OR x.platform_fee_usd<>round(x.platform_fee_usd,2)
    OR x.author_income_usd+x.platform_fee_usd<>x.total_price))
   OR (SELECT sum(author_income_usd) FROM public.author_store_order_items WHERE order_id=o.id) IS DISTINCT FROM o.author_income_usd
   OR (SELECT sum(platform_fee_usd) FROM public.author_store_order_items WHERE order_id=o.id) IS DISTINCT FROM o.platform_fee_usd
   THEN RAISE EXCEPTION 'SELLER_PDF_PROVIDER_ITEMS_MISMATCH'; END IF;
  -- Never combine this provider path with a previously created direct ABA snapshot.
  IF to_regclass('public.shadow_seller_pdf_checkout_snapshot_v1') IS NOT NULL THEN
   IF EXISTS(SELECT 1 FROM public.shadow_seller_pdf_checkout_snapshot_v1 WHERE order_id=o.id) THEN RAISE EXCEPTION 'SELLER_PDF_OLD_STAGING_PATH_CONFLICT'; END IF;
  END IF;
  v_now:=clock_timestamp();
  FOR i IN SELECT * FROM public.author_store_order_items WHERE order_id=o.id ORDER BY id LOOP
   SELECT e INTO STRICT v_entry FROM jsonb_array_elements(v_attribution->'items') e WHERE e->>'product_id'=i.product_id::text;
   SELECT e INTO STRICT v_json_item FROM jsonb_array_elements(o.items) e WHERE e->>'product_id'=i.product_id::text;
   IF v_entry->>'product_type' IS DISTINCT FROM 'pdf' OR v_entry->'quantity' IS DISTINCT FROM '1'::jsonb
    OR v_entry->'unit_price_usd' IS DISTINCT FROM to_jsonb(i.total_price)
    OR v_json_item->'author_income_usd' IS DISTINCT FROM to_jsonb(i.author_income_usd)
    OR v_json_item->'platform_fee_usd' IS DISTINCT FROM to_jsonb(i.platform_fee_usd)
    THEN RAISE EXCEPTION 'SELLER_PDF_PROVIDER_ITEM_SNAPSHOT_MISMATCH'; END IF;
   v_paid:=i.total_price; v_author:=i.author_income_usd; v_platform:=i.platform_fee_usd;
   v_author_net:=v_author; v_platform_net:=v_platform;
   v_price:=v_entry->'seller_price_snapshot_v1';
   v_key:='pdf:item:'||i.id::text;
   IF EXISTS(SELECT 1 FROM public.shadow_seller_commissions_v1 x WHERE x.sale_kind='pdf' AND x.source_key=v_key) THEN RAISE EXCEPTION 'SELLER_PDF_ORPHAN_COMMISSION'; END IF;
   IF p.enabled AND p.author_eligibility_mode='automatic' AND p.seller_discount_eligibility_mode='same_as_referral'
    AND v_stage>=50 AND v_author_share>=50 AND p_paid_at>=v_capture AND v_entry->>'source'='author_store'
    AND jsonb_typeof(v_price)='object' THEN
    v_original:=(v_price->>'original_price_usd')::numeric;
    IF v_original IS NULL OR v_original<v_paid OR v_original<>round(v_original,2)
     OR v_price->'paid_price_usd' IS DISTINCT FROM to_jsonb(v_paid)
     OR v_price->'author_price_usd' IS DISTINCT FROM to_jsonb(v_paid)
     OR (v_json_item->>'seller_original_price_usd')::numeric IS DISTINCT FROM v_original
     THEN RAISE EXCEPTION 'SELLER_PDF_PRICE_SNAPSHOT_MISMATCH'; END IF;
    IF v_paid*2>v_original THEN
     SELECT * INTO l FROM public.shadow_seller_pdf_story_links_v1 WHERE product_id=i.product_id AND enabled FOR SHARE;
     IF FOUND AND l.author_page_id=o.author_page_id AND l.author_user_id::text=v_share->>'author_user_id' AND l.author_user_id<>o.buyer_id
      AND public.shadow_seller_resolve_pdf_product_v1(l.story_id,o.buyer_id)=i.product_id
      AND NOT EXISTS(SELECT 1 FROM public.author_store_reader_downloads d WHERE d.buyer_id=o.buyer_id AND d.product_id=i.product_id AND d.order_id IS DISTINCT FROM o.id)
      AND NOT EXISTS(SELECT 1 FROM public.author_store_orders prior JOIN public.author_store_order_items pi ON pi.order_id=prior.id WHERE prior.id<>o.id AND prior.buyer_id=o.buyer_id AND prior.payment_status='paid' AND pi.product_id=i.product_id)
      THEN
      SELECT * INTO STRICT q FROM public.shadow_seller_resolve_commission_v1('pdf',v_key,o.buyer_id,l.story_id,l.author_user_id,v_original,v_paid,v_author,p_paid_at,false,true);
      IF q.allocation='seller' AND q.recipient_user_id<>l.author_user_id AND q.recipient_user_id<>o.buyer_id
       AND EXISTS(SELECT 1 FROM public.users u WHERE u.id=q.recipient_user_id AND u.is_active IS TRUE) THEN
       v_commission:=v_paid*0.10; v_source:=CASE WHEN v_author_share=50 THEN 'platform' ELSE 'author' END;
       IF v_author<v_commission THEN RAISE EXCEPTION 'SELLER_PDF_ORIGINAL_AUTHOR_ALLOCATION_REVIEW'; END IF;
       v_author_net:=v_author-CASE WHEN v_source='author' THEN v_commission ELSE 0 END;
       v_platform_net:=v_platform-CASE WHEN v_source='platform' THEN v_commission ELSE 0 END;
       SELECT * INTO STRICT q FROM public.shadow_seller_settle_commission_v1('pdf',v_key,o.buyer_id,l.story_id,l.author_user_id,v_original,v_paid,v_author,p_paid_at,false,true,v_rate,'author_revenue_settings:checkout_snapshot_v3');
       IF q.allocation IS DISTINCT FROM 'seller' OR q.new_allocation IS DISTINCT FROM true OR q.native_commission IS DISTINCT FROM v_commission
        OR q.recipient_user_id IS NULL OR q.recipient_user_id IN (o.buyer_id,l.author_user_id) THEN RAISE EXCEPTION 'SELLER_PDF_ALLOCATION_MISMATCH'; END IF;
       UPDATE public.shadow_seller_commissions_v1 SET funding_source=v_source,original_platform_amount=v_platform,stage_share_percent_at_sale=v_stage,author_share_percent_at_sale=v_author_share
        WHERE sale_kind='pdf' AND source_key=v_key RETURNING * INTO STRICT c;
       IF c.net_author_amount IS DISTINCT FROM v_author_net OR c.net_platform_amount IS DISTINCT FROM v_platform_net OR c.commission_amount IS DISTINCT FROM v_commission
        THEN RAISE EXCEPTION 'SELLER_PDF_EXACT_FUNDING_MISMATCH'; END IF;
       UPDATE public.author_store_order_items SET author_income_usd=v_author_net,platform_fee_usd=v_platform_net WHERE id=i.id;
       v_count:=v_count+1; v_commissions:=v_commissions+v_commission;
      END IF;
     END IF;
    END IF;
   END IF;
   v_total_author:=v_total_author+v_author_net; v_total_platform:=v_total_platform+v_platform_net;
  END LOOP;
  IF v_total_author+v_total_platform+v_commissions IS DISTINCT FROM o.total_usd THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_ACCOUNTING_MISMATCH'; END IF;
  -- Keep the legacy order JSON and relational item rows in sync, preserving
  -- every unrelated field. No rounding and no subsequent author-fee recompute.
  SELECT jsonb_agg(jsonb_set(jsonb_set(e.value,ARRAY['author_income_usd'],to_jsonb(x.author_income_usd),true),ARRAY['platform_fee_usd'],to_jsonb(x.platform_fee_usd),true) ORDER BY e.ordinality)
   INTO v_items FROM jsonb_array_elements(o.items) WITH ORDINALITY e(value,ordinality)
   JOIN public.author_store_order_items x ON x.order_id=o.id AND x.product_id::text=e.value->>'product_id';
  IF jsonb_array_length(v_items) IS DISTINCT FROM v_items_count THEN RAISE EXCEPTION 'SELLER_PDF_ORDER_JSON_MISMATCH'; END IF;
  UPDATE public.author_store_orders SET author_income_usd=v_total_author,platform_fee_usd=v_total_platform,items=v_items,
   request_payload=CASE WHEN v_count>0 THEN jsonb_set(o.request_payload,ARRAY['seller_pdf_accounting_v3'],jsonb_build_object('version',3,'commission_count',v_count,'commission_usd',v_commissions),true) ELSE o.request_payload END
   WHERE id=o.id AND payment_status='paid';
  IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_PDF_PAID_TRANSITION_CHANGED'; END IF;
  RETURN v_count;
 END; $fn$;
 REVOKE ALL ON FUNCTION public.shadow_seller_pdf_apply_verified_provider_v3(uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
END;
$install$;
COMMIT;
SELECT 'SQL 72' AS item, CASE WHEN current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN 'SKIPPED_STAGING_ONLY'
 WHEN to_regprocedure('public.shadow_seller_pdf_apply_verified_provider_v3(uuid,timestamptz)') IS NOT NULL THEN 'INSTALLED_STAGING' ELSE 'REVIEW' END AS status;
