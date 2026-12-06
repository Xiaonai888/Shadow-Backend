-- Batch 55: shared ABA (Telegram receipt) paid transition + exact PDF commission.
-- Isolated STAGING only. Requires installed 67/68 (funding V2), 59 (mapping),
-- and existing atomic wallet routines. Never enable the old ABA staging bridge
-- concurrently. No backfill, no receipt fabrication, no production activation.
-- The trusted ABA bot must still check the merchant and unique order match.
BEGIN;
DO $install$
BEGIN
 IF current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN
  RAISE NOTICE 'SKIPPED_STAGING_ONLY'; RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled)
 OR to_regprocedure('public.shadow_seller_funding_quote_v2(text,numeric,numeric,numeric,numeric,numeric,numeric)') IS NULL
 OR to_regprocedure('public.shadow_seller_settle_commission_v1(text,text,uuid,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean,boolean,numeric,text)') IS NULL
 THEN RAISE EXCEPTION 'SELLER_PDF_SHARED_ABA_PREREQUISITES'; END IF;
 -- These live columns were confirmed unconstrained numeric in SQL 63 output.
 -- Do not allow a typmod to silently round exact tenth-cent allocations.
 IF (SELECT count(*) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
  AND c.relname IN ('author_store_orders','author_store_order_items')
  AND a.attname IN ('author_income_usd','platform_fee_usd') AND a.attnum>0 AND NOT a.attisdropped
  AND a.atttypid='numeric'::regtype AND a.atttypmod=-1)<>4 THEN
  RAISE EXCEPTION 'SELLER_PDF_EXACT_MONEY_COLUMNS_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.shadow_seller_commissions_v1'::regclass
  AND conname='shadow_seller_funding_source_v2') THEN RAISE EXCEPTION 'SELLER_PDF_FUNDING_SCHEMA_REQUIRED'; END IF;
 -- Shadow pays the whole 10% even during the existing first-100-sales fee
 -- waiver. Negative net platform revenue is a real subsidy, not author debt.
 -- Only PDF platform-funded events may have a negative platform net; preserve
 -- all other legacy and episode constraints. No CASCADE, no history rewrite.
 ALTER TABLE public.shadow_seller_commissions_v1 DROP CONSTRAINT shadow_seller_funding_source_v2;
 ALTER TABLE public.shadow_seller_commissions_v1 ADD CONSTRAINT shadow_seller_funding_source_v2 CHECK (
  (funding_source='author' AND original_platform_amount IS NULL AND stage_share_percent_at_sale IS NULL AND author_share_percent_at_sale IS NULL)
  OR (funding_source IN ('author','platform') AND original_platform_amount IS NOT NULL AND stage_share_percent_at_sale IS NOT NULL AND author_share_percent_at_sale IS NOT NULL
   AND stage_share_percent_at_sale BETWEEN 50 AND 100 AND author_share_percent_at_sale BETWEEN stage_share_percent_at_sale AND 100
   AND original_platform_amount>=0 AND original_author_amount+original_platform_amount<=paid_amount AND paid_amount*2>original_amount
   AND ((funding_source='platform' AND author_share_percent_at_sale=50 AND (sale_kind='pdf' OR original_platform_amount>=paid_amount*0.10))
    OR (funding_source='author' AND author_share_percent_at_sale>50))));
 CREATE TABLE IF NOT EXISTS public.shadow_seller_pdf_shared_aba_claims_v3 (
  order_id uuid PRIMARY KEY, telegram_payment_id uuid NOT NULL UNIQUE,
  bank_reference text NOT NULL UNIQUE, buyer_id uuid NOT NULL,
  paid_usd numeric(12,2) NOT NULL CHECK(paid_usd>0),
  paid_at timestamptz NOT NULL, commission_count integer NOT NULL CHECK(commission_count>=0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
 );
 CREATE UNIQUE INDEX IF NOT EXISTS shadow_seller_pdf_shared_aba_ref_ci_v3 ON public.shadow_seller_pdf_shared_aba_claims_v3(lower(bank_reference));
 ALTER TABLE public.shadow_seller_pdf_shared_aba_claims_v3 ENABLE ROW LEVEL SECURITY;
 ALTER TABLE public.shadow_seller_pdf_shared_aba_claims_v3 FORCE ROW LEVEL SECURITY;
 REVOKE ALL ON TABLE public.shadow_seller_pdf_shared_aba_claims_v3 FROM PUBLIC,anon,authenticated,service_role;
 CREATE OR REPLACE FUNCTION public.shadow_seller_pdf_claim_shared_aba_v3(p_order uuid,p_receipt uuid,p_ref text,p_window_minutes integer)
 RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 DECLARE o public.author_store_orders%ROWTYPE; r public.telegram_payments%ROWTYPE;
 a public.shadow_seller_pdf_shared_aba_claims_v3%ROWTYPE; p public.shadow_seller_policy_v1%ROWTYPE;
 i public.author_store_order_items%ROWTYPE; l public.shadow_seller_pdf_story_links_v1%ROWTYPE;
 c public.shadow_seller_commissions_v1%ROWTYPE; q record;
 v_ref text:=btrim(coalesce(p_ref,'')); v_start timestamptz; v_end timestamptz;
 v_attribution jsonb; v_share jsonb; v_entry jsonb; v_price jsonb; v_json_item jsonb;
 v_stage numeric; v_author_share numeric; v_rate numeric; v_capture timestamptz;
 v_original numeric; v_paid numeric; v_author numeric; v_platform numeric; v_commission numeric;
 v_author_net numeric; v_platform_net numeric; v_source text; v_key text;
 v_items_count integer; v_count integer:=0; v_subtotal numeric; v_total_author numeric:=0; v_total_platform numeric:=0;
 v_commissions numeric:=0; v_items jsonb; v_now timestamptz;
 BEGIN
  IF p_order IS NULL OR p_receipt IS NULL OR v_ref !~ '^[A-Za-z0-9_-]{1,200}$'
   OR p_window_minutes IS NULL OR p_window_minutes NOT BETWEEN 3 AND 120 THEN RAISE EXCEPTION 'SELLER_PDF_INVALID_TELEGRAM_CLAIM'; END IF;
  -- Match the existing Referral receipt advisory lock; all legacy paths must
  -- still be audited before production because not all acquire this lock.
  PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_aba:'||v_ref,0));
  SELECT * INTO STRICT p FROM public.shadow_seller_policy_v1 WHERE id=1 FOR SHARE;
  SELECT * INTO STRICT o FROM public.author_store_orders WHERE id=p_order FOR UPDATE;
  SELECT * INTO STRICT r FROM public.telegram_payments WHERE id=p_receipt FOR UPDATE;
  SELECT * INTO a FROM public.shadow_seller_pdf_shared_aba_claims_v3 WHERE order_id=p_order;
  IF FOUND THEN
   IF a.telegram_payment_id IS DISTINCT FROM p_receipt OR a.bank_reference IS DISTINCT FROM v_ref OR a.buyer_id IS DISTINCT FROM o.buyer_id
    OR a.paid_usd IS DISTINCT FROM o.total_usd OR a.paid_usd IS DISTINCT FROM r.amount_usd OR r.trx_id IS DISTINCT FROM v_ref
    OR o.payment_status IS DISTINCT FROM 'paid' OR o.aba_transaction_id IS DISTINCT FROM v_ref
    OR r.matched_user_id IS DISTINCT FROM o.buyer_id THEN RAISE EXCEPTION 'SELLER_PDF_TELEGRAM_REPLAY_MISMATCH'; END IF;
   RETURN jsonb_build_object('orderId',p_order,'state','claimed','replay',true);
  END IF;
  IF o.buyer_id IS NULL OR o.currency IS DISTINCT FROM 'USD' OR o.status IS DISTINCT FROM 'waiting_payment'
   OR o.order_status IS DISTINCT FROM 'waiting_payment' OR o.payment_status IS DISTINCT FROM 'pending' OR o.paid_at IS NOT NULL
   OR o.request_payload->>'payment_method' IS DISTINCT FROM 'aba_payment_link' OR o.aba_payload->>'mode' IS DISTINCT FROM 'shared_aba_payment_link'
   OR o.request_payload ? 'binance_purchase_id' OR coalesce(o.delivery_fee,0)<>0 OR coalesce(o.delivery_fee_usd,0)<>0
   OR o.total_usd IS NULL OR o.total_usd<=0 OR o.total_usd<>round(o.total_usd,2) OR o.total_usd IS DISTINCT FROM o.total_amount
   OR o.total_usd IS DISTINCT FROM o.product_subtotal_usd OR o.total_usd IS DISTINCT FROM o.subtotal_usd
   OR r.trx_id IS DISTINCT FROM v_ref OR r.currency IS DISTINCT FROM 'USD' OR r.amount_usd IS DISTINCT FROM o.total_usd
   OR r.status IS DISTINCT FROM 'received' OR r.match_status IS DISTINCT FROM 'unmatched' OR r.matched_payment_id IS NOT NULL OR r.matched_user_id IS NOT NULL
   OR r.transaction_time IS NULL OR r.transaction_time>clock_timestamp() THEN RAISE EXCEPTION 'SELLER_PDF_TELEGRAM_RECEIPT_MISMATCH'; END IF;
  v_start:=r.transaction_time-p_window_minutes*interval '1 minute'; v_end:=r.transaction_time+interval '5 minutes';
  IF o.created_at NOT BETWEEN v_start AND v_end THEN RAISE EXCEPTION 'SELLER_PDF_TELEGRAM_WINDOW_MISMATCH'; END IF;
  -- Recheck the bot's actual three-way match using durable receipt data.
  IF (SELECT count(*) FROM public.author_store_orders x WHERE x.status='waiting_payment' AND x.total_usd=r.amount_usd
   AND x.created_at BETWEEN v_start AND v_end AND coalesce(x.request_payload->>'payment_method','') NOT ILIKE '%binance%'
   AND coalesce(x.request_payload->>'binance_purchase_id','')='')<>1
   OR EXISTS(SELECT 1 FROM public.payment_transactions x WHERE x.status='waiting_payment' AND x.amount_usd=r.amount_usd
    AND x.payment_method IN ('aba_payment_link','premium_aba_payment_link') AND x.created_at BETWEEN v_start AND v_end)
   OR EXISTS(SELECT 1 FROM public.shadow_mall_orders x WHERE x.status='waiting_payment' AND x.total_usd=r.amount_usd AND x.created_at BETWEEN v_start AND v_end)
   THEN RAISE EXCEPTION 'SELLER_PDF_TELEGRAM_MATCH_AMBIGUOUS'; END IF;
  IF EXISTS(SELECT 1 FROM public.author_store_orders x WHERE x.id<>o.id AND lower(coalesce(x.aba_transaction_id,''))=lower(v_ref))
   OR EXISTS(SELECT 1 FROM public.payment_transactions x WHERE lower(coalesce(x.aba_trx_id,''))=lower(v_ref) OR lower(coalesce(x.aba_transaction_id,''))=lower(v_ref) OR x.telegram_payment_id=p_receipt)
   OR EXISTS(SELECT 1 FROM public.shadow_mall_orders x WHERE lower(coalesce(x.aba_transaction_id,''))=lower(v_ref))
   OR EXISTS(SELECT 1 FROM public.author_store_pdf_manual_settlements x WHERE lower(x.bank_reference)=lower(v_ref))
   OR EXISTS(SELECT 1 FROM public.shadow_seller_pdf_shared_aba_claims_v3 x WHERE x.telegram_payment_id=p_receipt OR lower(x.bank_reference)=lower(v_ref))
   THEN RAISE EXCEPTION 'SELLER_PDF_TELEGRAM_REFERENCE_USED'; END IF;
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
   THEN RAISE EXCEPTION 'SELLER_PDF_TELEGRAM_ITEMS_MISMATCH'; END IF;
  -- Never combine this shared-link path with a previously created direct ABA snapshot.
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
    THEN RAISE EXCEPTION 'SELLER_PDF_TELEGRAM_ITEM_SNAPSHOT_MISMATCH'; END IF;
   v_paid:=i.total_price; v_author:=i.author_income_usd; v_platform:=i.platform_fee_usd;
   v_author_net:=v_author; v_platform_net:=v_platform;
   v_price:=v_entry->'seller_price_snapshot_v1';
   v_key:='pdf:item:'||i.id::text;
   IF EXISTS(SELECT 1 FROM public.shadow_seller_commissions_v1 x WHERE x.sale_kind='pdf' AND x.source_key=v_key) THEN RAISE EXCEPTION 'SELLER_PDF_ORPHAN_COMMISSION'; END IF;
   IF p.enabled AND p.author_eligibility_mode='automatic' AND p.seller_discount_eligibility_mode='same_as_referral'
    AND v_stage>=50 AND v_author_share>=50 AND r.transaction_time>=v_capture AND v_entry->>'source'='author_store'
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
      AND NOT EXISTS(SELECT 1 FROM public.author_store_reader_downloads d WHERE d.buyer_id=o.buyer_id AND d.product_id=i.product_id)
      THEN
      SELECT * INTO STRICT q FROM public.shadow_seller_resolve_commission_v1('pdf',v_key,o.buyer_id,l.story_id,l.author_user_id,v_original,v_paid,v_author,r.transaction_time,false,true);
      IF q.allocation='seller' AND q.recipient_user_id<>l.author_user_id AND q.recipient_user_id<>o.buyer_id
       AND EXISTS(SELECT 1 FROM public.users u WHERE u.id=q.recipient_user_id AND u.is_active IS TRUE) THEN
       v_commission:=v_paid*0.10; v_source:=CASE WHEN v_author_share=50 THEN 'platform' ELSE 'author' END;
       IF v_author<v_commission THEN RAISE EXCEPTION 'SELLER_PDF_ORIGINAL_AUTHOR_ALLOCATION_REVIEW'; END IF;
       v_author_net:=v_author-CASE WHEN v_source='author' THEN v_commission ELSE 0 END;
       v_platform_net:=v_platform-CASE WHEN v_source='platform' THEN v_commission ELSE 0 END;
       SELECT * INTO STRICT q FROM public.shadow_seller_settle_commission_v1('pdf',v_key,o.buyer_id,l.story_id,l.author_user_id,v_original,v_paid,v_author,r.transaction_time,false,true,v_rate,'author_revenue_settings:checkout_snapshot_v3');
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
   request_payload=CASE WHEN v_count>0 THEN jsonb_set(o.request_payload,ARRAY['seller_pdf_accounting_v3'],jsonb_build_object('version',3,'commission_count',v_count,'commission_usd',v_commissions),true) ELSE o.request_payload END,
   status='under_review',order_status='under_review',payment_status='paid',aba_transaction_id=v_ref,paid_at=r.transaction_time,updated_at=v_now,
   callback_payload=jsonb_build_object('source','telegram_aba_alert','telegram_payment_id',r.id,'trx_id',r.trx_id,'apv',r.apv,'amount_usd',r.amount_usd,'payer_name',r.payer_name,'payer_phone_last',r.payer_phone_last,'bank_name',r.bank_name,'raw_text',r.raw_text)
   WHERE id=o.id AND status='waiting_payment' AND payment_status='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_PDF_PAID_TRANSITION_CHANGED'; END IF;
  INSERT INTO public.shadow_seller_pdf_shared_aba_claims_v3(order_id,telegram_payment_id,bank_reference,buyer_id,paid_usd,paid_at,commission_count)
   VALUES(o.id,r.id,v_ref,o.buyer_id,o.total_usd,r.transaction_time,v_count);
  UPDATE public.telegram_payments SET matched_user_id=o.buyer_id,match_status='author_store_under_review',status='under_review',
   match_reason='Verified PDF payment; PDF access finalization pending.',updated_at=v_now
   WHERE id=r.id AND status='received' AND match_status='unmatched' AND matched_user_id IS NULL AND matched_payment_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_PDF_TELEGRAM_RECEIPT_CHANGED'; END IF;
  RETURN jsonb_build_object('orderId',p_order,'state','claimed','replay',false);
 END; $fn$;
 REVOKE ALL ON FUNCTION public.shadow_seller_pdf_claim_shared_aba_v3(uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated,service_role;
 GRANT EXECUTE ON FUNCTION public.shadow_seller_pdf_claim_shared_aba_v3(uuid,uuid,text,integer) TO service_role;
END;
$install$;
COMMIT;
SELECT 'SQL 71' AS item, CASE WHEN current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN 'SKIPPED_STAGING_ONLY'
 WHEN to_regprocedure('public.shadow_seller_pdf_claim_shared_aba_v3(uuid,uuid,text,integer)') IS NOT NULL THEN 'INSTALLED_STAGING'
 ELSE 'REVIEW' END AS status;
