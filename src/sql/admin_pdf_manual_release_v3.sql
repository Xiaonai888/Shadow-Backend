-- Additive migration: retain v1/v2 and all original recovery routes.
-- One real bank payment, one author-store order, up to 10 distinct PDFs.
-- Different author pages need separate bank payments (existing order accounting model).
BEGIN;
CREATE OR REPLACE FUNCTION public.admin_pdf_manual_release_v3(
  p_buyer_id uuid, p_product_ids uuid[], p_reference text,
  p_amount numeric, p_paid_at timestamptz, p_admin_id text,
  p_admin_email text, p_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_buyer public.users%ROWTYPE;
  v_product public.author_store_products%ROWTYPE;
  v_order public.author_store_orders%ROWTYPE;
  v_reference text := trim(coalesce(p_reference,''));
  v_count integer := coalesce(cardinality(p_product_ids),0);
  v_author uuid;
  v_number text;
  v_list_total numeric := 0;
  v_price numeric;
  v_fee numeric;
  v_total_fee numeric := 0;
  v_used bigint;
  v_items jsonb := '[]'::jsonb;
  v_row record;
  v_paid_cents numeric;
  v_allocated numeric := 0;
BEGIN
  IF p_buyer_id IS NULL OR v_count NOT BETWEEN 1 AND 10 OR
    array_ndims(p_product_ids) IS DISTINCT FROM 1 OR
    array_position(p_product_ids,NULL) IS NOT NULL OR
    (SELECT count(DISTINCT x) FROM unnest(p_product_ids) AS u(x)) <> v_count OR
    v_reference !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{5,99}$' OR
    p_amount IS NULL OR p_amount <= 0 OR p_amount > 100000 OR p_amount <> round(p_amount,2) OR
    p_paid_at IS NULL OR p_paid_at > now() + interval '5 minutes' OR
    trim(coalesce(p_admin_id,'')) = '' OR trim(coalesce(p_admin_email,'')) = '' OR
    length(trim(coalesce(p_reason,''))) NOT BETWEEN 12 AND 500 THEN
    RAISE EXCEPTION 'Invalid manual release information';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('pdf-manual-ref:' || lower(v_reference),0));
  PERFORM pg_advisory_xact_lock(hashtextextended('pdf-manual-buyer:' || p_buyer_id::text,0));
  SELECT * INTO STRICT v_buyer FROM public.users WHERE id=p_buyer_id;

  -- Preserve existing single-PDF recovery/confirmation semantics when an original order exists.
  IF v_count=1 AND EXISTS (
    SELECT 1 FROM public.author_store_orders o JOIN public.author_store_order_items i ON i.order_id=o.id
    WHERE o.buyer_id=p_buyer_id AND i.product_id=p_product_ids[1]
      AND o.payment_status='pending' AND o.status IN ('waiting_payment','expired','under_review')
  ) THEN
    RETURN public.admin_pdf_manual_release_v2(p_buyer_id,p_product_ids[1],v_reference,p_amount,p_paid_at,p_admin_id,p_admin_email,p_reason);
  END IF;

  IF EXISTS (SELECT 1 FROM public.author_store_pdf_manual_settlements WHERE lower(bank_reference)=lower(v_reference))
    OR EXISTS (SELECT 1 FROM public.payment_transactions WHERE lower(coalesce(aba_trx_id,''))=lower(v_reference))
    OR EXISTS (SELECT 1 FROM public.admin_payment_recovery_actions WHERE lower(coalesce(reference,''))=lower(v_reference))
    OR EXISTS (SELECT 1 FROM public.author_store_orders WHERE lower(coalesce(aba_transaction_id,''))=lower(v_reference)) THEN
    RAISE EXCEPTION 'Bank reference has already been used';
  END IF;

  -- Lock selected product rows in deterministic order and check current prices/file availability.
  FOR v_product IN SELECT * FROM public.author_store_products
    WHERE id=ANY(p_product_ids) ORDER BY id FOR UPDATE
  LOOP
    IF v_product.product_type IS DISTINCT FROM 'pdf' OR v_product.status IS DISTINCT FROM 'active'
      OR coalesce(nullif(v_product.pdf_storage_key,''),nullif(v_product.pdf_file_url,'')) IS NULL THEN
      RAISE EXCEPTION 'PDF is inactive or unavailable';
    END IF;
    IF v_author IS NULL THEN v_author := v_product.author_page_id; END IF;
    IF v_author IS NULL OR v_product.author_page_id IS DISTINCT FROM v_author THEN
      RAISE EXCEPTION 'Select PDFs from the same author page for one bank payment';
    END IF;
    v_price := round(coalesce(nullif(v_product.sale_price,0),v_product.original_price,0)::numeric,2);
    IF v_price <= 0 THEN RAISE EXCEPTION 'PDF price is invalid'; END IF;
    v_list_total := v_list_total + v_price;
  END LOOP;
  IF (SELECT count(*) FROM public.author_store_products WHERE id=ANY(p_product_ids)) <> v_count THEN
    RAISE EXCEPTION 'One or more PDFs do not exist';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.author_pages WHERE id=v_author AND status='active') THEN
    RAISE EXCEPTION 'Author page is inactive';
  END IF;
  IF EXISTS (SELECT 1 FROM public.author_store_reader_downloads WHERE buyer_id=p_buyer_id AND product_id=ANY(p_product_ids)) THEN
    RAISE EXCEPTION 'Reader already owns a selected PDF';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.author_store_orders o JOIN public.author_store_order_items i ON i.order_id=o.id
    WHERE o.buyer_id=p_buyer_id AND i.product_id=ANY(p_product_ids)
      AND (o.payment_status='paid' OR (o.payment_status='pending' AND o.status IN ('waiting_payment','expired','under_review')))
  ) THEN RAISE EXCEPTION 'An original order exists; use Order Recovery before creating a new sale'; END IF;
  IF p_amount > v_list_total OR p_amount*100 < v_count THEN
    RAISE EXCEPTION 'Received amount must not exceed current total and every PDF must receive at least one cent';
  END IF;

  -- Preserve v2 author-store fee policy. Allocate verified net amount proportionally
  -- using largest remainder in integer cents; stable product UUID tie-break.
  PERFORM pg_advisory_xact_lock(hashtextextended('pdf-manual-author:' || v_author::text,0));
  SELECT coalesce(sum(greatest(1,coalesce(i.quantity,1))),0) INTO v_used
  FROM public.author_store_orders o JOIN public.author_store_order_items i ON i.order_id=o.id
  WHERE o.author_page_id=v_author AND lower(coalesce(o.order_status,o.status,'')) IN ('confirmed','preparing','shipped','completed')
    AND lower(coalesce(i.product_type,''))='pdf';
  v_paid_cents := p_amount*100;
  FOR v_row IN
    WITH prices AS (
      SELECT id, round(coalesce(nullif(sale_price,0),original_price,0)::numeric,2) AS list_price
      FROM public.author_store_products WHERE id=ANY(p_product_ids)
    ), weights AS (
      SELECT id,list_price, div(v_paid_cents*(list_price*100),v_list_total*100) AS base_cents,
        mod(v_paid_cents*(list_price*100),v_list_total*100) AS remainder FROM prices
    ), ranked AS (
      SELECT *, row_number() OVER (ORDER BY remainder DESC,id) AS rank,
        sum(base_cents) OVER () AS base_total FROM weights
    ) SELECT id,list_price,(base_cents+CASE WHEN rank<=v_paid_cents-base_total THEN 1 ELSE 0 END)/100 AS amount
      FROM ranked ORDER BY id
  LOOP
    SELECT * INTO STRICT v_product FROM public.author_store_products WHERE id=v_row.id;
    v_price := v_row.amount;
    IF v_price <= 0 THEN RAISE EXCEPTION 'Discount leaves a PDF with zero revenue; verify payment amount'; END IF;
    v_fee := CASE WHEN v_used < 100 THEN 0 ELSE round(v_price*0.10,2) END;
    v_used := v_used + 1;
    v_total_fee := v_total_fee + v_fee;
    v_allocated := v_allocated + v_price;
    v_items := v_items || jsonb_build_array(jsonb_build_object('product_id',v_product.id,'author_page_id',v_product.author_page_id,
      'seller_user_id',v_product.user_id,'title',v_product.title,'product_title',v_product.title,'product_type','pdf',
      'cover_url',coalesce(v_product.cover_url,''),'quantity',1,'unit_price_usd',v_price,'total_usd',v_price,
      'platform_fee_rate',0.10,'platform_fee_usd',v_fee,'author_income_usd',v_price-v_fee));
  END LOOP;
  IF v_allocated <> p_amount OR jsonb_array_length(v_items) <> v_count THEN
    RAISE EXCEPTION 'Payment allocation mismatch';
  END IF;

  v_number := 'A' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));
  INSERT INTO public.author_store_orders (
    author_page_id,buyer_id,order_id,order_number,cart_signature,items,buyer_profile,buyer_name,buyer_phone,buyer_email,delivery_address,
    subtotal,delivery_fee,total_amount,subtotal_usd,delivery_fee_usd,total_usd,product_subtotal_usd,
    platform_fee_rate,platform_fee_usd,author_income_usd,currency,status,payment_status,order_status,pdf_unlock_status,
    note,request_payload,aba_payload,expires_at,updated_at
  ) VALUES (
    v_author,p_buyer_id,v_number,v_number,'manual:'||v_number,v_items,
    jsonb_build_object('name',coalesce(v_buyer.name,v_buyer.username,'')),coalesce(v_buyer.name,v_buyer.username,''),'',coalesce(v_buyer.email,''),'',
    p_amount,0,p_amount,p_amount,0,p_amount,p_amount,0.10,v_total_fee,p_amount-v_total_fee,'USD','waiting_payment','pending','waiting_payment','pending',
    '',jsonb_build_object('payment_method','aba_manual','source','admin_manual_pdf','list_total_usd',v_list_total,'discount_usd',v_list_total-p_amount),
    '{}'::jsonb,now()+interval '15 minutes',now()
  ) RETURNING * INTO v_order;
  INSERT INTO public.author_store_order_items(order_id,product_id,product_title,product_type,cover_url,quantity,unit_price,total_price,platform_fee_rate,platform_fee_usd,author_income_usd)
    SELECT v_order.id,(j->>'product_id')::uuid,j->>'product_title','pdf',j->>'cover_url',1,
      (j->>'unit_price_usd')::numeric,(j->>'total_usd')::numeric,0.10,(j->>'platform_fee_usd')::numeric,(j->>'author_income_usd')::numeric
    FROM jsonb_array_elements(v_items) AS i(j);
  -- Reuse v1: one actual bank reference for one PDF-only order (supports multiple items).
  PERFORM public.admin_author_store_pdf_manual_confirm_v1(v_order.id,p_buyer_id,v_reference,p_amount,p_paid_at,p_admin_id,p_admin_email,p_reason);
  INSERT INTO public.author_store_reader_downloads(buyer_id,author_page_id,product_id,order_id,order_number,title,cover_url,pdf_file_url,pdf_file_name,access_rule)
    SELECT p_buyer_id,p.author_page_id,p.id,v_order.id,v_order.order_id,coalesce(p.title,''),coalesce(p.cover_url,''),
      coalesce(p.pdf_file_url,''),coalesce(nullif(p.pdf_file_name,''),p.title||'.pdf','download.pdf'),coalesce(p.access_rule,'download')
    FROM public.author_store_products p WHERE p.id=ANY(p_product_ids);
  UPDATE public.author_store_orders SET status='confirmed',order_status='confirmed',pdf_unlock_status='unlocked',pdf_unlock_count=v_count,
    pdf_unlocked_at=now(),confirmed_at=coalesce(confirmed_at,now()),updated_at=now() WHERE id=v_order.id AND payment_status='paid';
  IF NOT FOUND THEN RAISE EXCEPTION 'Order confirmation failed'; END IF;
  IF (SELECT count(DISTINCT product_id) FROM public.author_store_reader_downloads WHERE buyer_id=p_buyer_id AND order_id=v_order.id AND product_id=ANY(p_product_ids)) <> v_count THEN
    RAISE EXCEPTION 'PDF access verification failed';
  END IF;
  UPDATE public.author_store_pdf_recovery_jobs SET status='completed',locked_until=NULL,last_result='purchased',last_error=NULL,updated_at=now() WHERE order_id=v_order.id;
  INSERT INTO public.author_store_pdf_recovery_actions(order_id,order_number,buyer_id,source,result,payment_status_before,pdf_status_before,admin_id,admin_email,reason)
    VALUES(v_order.id,v_order.order_id,p_buyer_id,'admin','purchased','pending','pending',p_admin_id,p_admin_email,p_reason);
  RETURN jsonb_build_object('ok',true,'order_id',v_order.order_id,'order_row_id',v_order.id,'created_order',true,'state','purchased','pdf_count',v_count,'granted_count',v_count,'amount_usd',p_amount);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_pdf_manual_release_v3(uuid,uuid[],text,numeric,timestamptz,text,text,text) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_pdf_manual_release_v3(uuid,uuid[],text,numeric,timestamptz,text,text,text) TO service_role;
COMMIT;
