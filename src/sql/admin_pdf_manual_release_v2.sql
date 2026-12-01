-- Run in Supabase SQL Editor before deploying the backend.
-- One verified payment, one PDF, one reader; all database writes are atomic.
BEGIN;
CREATE OR REPLACE FUNCTION public.admin_pdf_manual_release_v2(
  p_buyer_id uuid, p_product_id uuid, p_reference text,
  p_amount numeric, p_paid_at timestamptz, p_admin_id text,
  p_admin_email text, p_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_buyer public.users%ROWTYPE;
  v_product public.author_store_products%ROWTYPE;
  v_order public.author_store_orders%ROWTYPE;
  v_reference text := trim(coalesce(p_reference, ''));
  v_candidate_count integer;
  v_number text;
  v_price numeric;
  v_fee numeric;
  v_used bigint;
  v_items jsonb;
  v_created boolean := false;
BEGIN
  IF p_buyer_id IS NULL OR p_product_id IS NULL OR
    v_reference !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{5,99}$' OR
    p_amount IS NULL OR p_amount <= 0 OR p_amount > 100000 OR p_amount <> round(p_amount,2) OR
    p_paid_at IS NULL OR p_paid_at > now() + interval '5 minutes' OR
    trim(coalesce(p_admin_id,'')) = '' OR trim(coalesce(p_admin_email,'')) = '' OR
    length(trim(coalesce(p_reason,''))) NOT BETWEEN 12 AND 500 THEN
    RAISE EXCEPTION 'Invalid manual release information';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('pdf-manual-ref:' || lower(v_reference),0));
  PERFORM pg_advisory_xact_lock(hashtextextended('pdf-manual-buyer:' || p_buyer_id::text,0));
  SELECT * INTO STRICT v_buyer FROM public.users WHERE id = p_buyer_id;
  SELECT * INTO STRICT v_product FROM public.author_store_products
    WHERE id = p_product_id AND product_type = 'pdf' FOR UPDATE;
  IF coalesce(nullif(v_product.pdf_storage_key,''),nullif(v_product.pdf_file_url,'')) IS NULL THEN
    RAISE EXCEPTION 'PDF file is unavailable';
  END IF;
  IF EXISTS (SELECT 1 FROM public.author_store_reader_downloads WHERE buyer_id=p_buyer_id AND product_id=p_product_id) THEN
    RAISE EXCEPTION 'Reader already owns this PDF';
  END IF;
  IF EXISTS (SELECT 1 FROM public.author_store_pdf_manual_settlements WHERE lower(bank_reference)=lower(v_reference))
    OR EXISTS (SELECT 1 FROM public.payment_transactions WHERE lower(coalesce(aba_trx_id,''))=lower(v_reference))
    OR EXISTS (SELECT 1 FROM public.admin_payment_recovery_actions WHERE lower(coalesce(reference,''))=lower(v_reference)) THEN
    RAISE EXCEPTION 'Bank reference has already been used';
  END IF;
  -- Never create a second sale if a paid order or another unresolved order exists.
  IF EXISTS (
    SELECT 1 FROM public.author_store_orders o JOIN public.author_store_order_items i ON i.order_id=o.id
    WHERE o.buyer_id=p_buyer_id AND i.product_id=p_product_id AND o.payment_status='paid'
  ) THEN RAISE EXCEPTION 'Paid order already exists; use Order Recovery'; END IF;

  SELECT count(DISTINCT o.id) INTO v_candidate_count
  FROM public.author_store_orders o JOIN public.author_store_order_items i ON i.order_id=o.id
  WHERE o.buyer_id=p_buyer_id AND i.product_id=p_product_id AND o.payment_status='pending'
    AND o.status IN ('waiting_payment','expired','under_review');
  IF v_candidate_count > 1 THEN RAISE EXCEPTION 'Multiple original orders found; use Order Recovery to select the exact order'; END IF;
  IF v_candidate_count = 1 THEN
    SELECT o.* INTO STRICT v_order FROM public.author_store_orders o
    WHERE o.buyer_id=p_buyer_id AND o.payment_status='pending' AND o.status IN ('waiting_payment','expired','under_review')
      AND EXISTS (SELECT 1 FROM public.author_store_order_items i WHERE i.order_id=o.id AND i.product_id=p_product_id)
    FOR UPDATE;
    IF (SELECT count(*) FROM public.author_store_order_items WHERE order_id=v_order.id) <> 1
      OR NOT EXISTS (SELECT 1 FROM public.author_store_order_items WHERE order_id=v_order.id AND product_id=p_product_id AND product_type='pdf' AND quantity=1) THEN
      RAISE EXCEPTION 'Original order contains other items; use Order Recovery';
    END IF;
    IF v_order.status NOT IN ('waiting_payment','expired') THEN RAISE EXCEPTION 'Original order is under review; use Order Recovery'; END IF;
  ELSE
    IF v_product.status IS DISTINCT FROM 'active' OR NOT EXISTS (SELECT 1 FROM public.author_pages WHERE id=v_product.author_page_id AND status='active') THEN
      RAISE EXCEPTION 'PDF or author page is inactive';
    END IF;
    -- Match normal non-promotion checkout price; historical discounts require the original order.
    v_price := round(coalesce(nullif(v_product.sale_price,0),v_product.original_price,0)::numeric,2);
    IF v_price <= 0 OR p_amount <> v_price THEN RAISE EXCEPTION 'Received amount must match current PDF price; use the original order for discounted payments'; END IF;
    -- Same author-store fee policy: first 100 PDF sales free, then 10%.
    PERFORM pg_advisory_xact_lock(hashtextextended('pdf-manual-author:' || v_product.author_page_id::text,0));
    SELECT coalesce(sum(greatest(1,coalesce(i.quantity,1))),0) INTO v_used
    FROM public.author_store_orders o JOIN public.author_store_order_items i ON i.order_id=o.id
    WHERE o.author_page_id=v_product.author_page_id AND lower(coalesce(o.order_status,o.status,'')) IN ('confirmed','preparing','shipped','completed')
      AND lower(coalesce(i.product_type,''))='pdf';
    v_fee := CASE WHEN v_used < 100 THEN 0 ELSE round(v_price*0.10,2) END;
    v_number := 'A' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));
    v_items := jsonb_build_array(jsonb_build_object('product_id',v_product.id,'author_page_id',v_product.author_page_id,
      'seller_user_id',v_product.user_id,'title',v_product.title,'product_title',v_product.title,'product_type','pdf',
      'cover_url',coalesce(v_product.cover_url,''),'quantity',1,'unit_price_usd',v_price,'total_usd',v_price,
      'platform_fee_rate',0.10,'platform_fee_usd',v_fee,'author_income_usd',v_price-v_fee));
    INSERT INTO public.author_store_orders (
      author_page_id,buyer_id,order_id,order_number,cart_signature,items,buyer_profile,buyer_name,buyer_phone,buyer_email,delivery_address,
      subtotal,delivery_fee,total_amount,subtotal_usd,delivery_fee_usd,total_usd,product_subtotal_usd,
      platform_fee_rate,platform_fee_usd,author_income_usd,currency,status,payment_status,order_status,pdf_unlock_status,
      note,request_payload,aba_payload,expires_at,updated_at
    ) VALUES (
      v_product.author_page_id,p_buyer_id,v_number,v_number,'manual:' || v_number,v_items,
      jsonb_build_object('name',coalesce(v_buyer.name,v_buyer.username,'')),coalesce(v_buyer.name,v_buyer.username,''),'',coalesce(v_buyer.email,''),'',
      v_price,0,v_price,v_price,0,v_price,v_price,0.10,v_fee,v_price-v_fee,'USD','waiting_payment','pending','waiting_payment','pending',
      '',jsonb_build_object('payment_method','aba_manual','source','admin_manual_pdf'), '{}'::jsonb,now()+interval '15 minutes',now()
    ) RETURNING * INTO v_order;
    INSERT INTO public.author_store_order_items(order_id,product_id,product_title,product_type,cover_url,quantity,unit_price,total_price,platform_fee_rate,platform_fee_usd,author_income_usd)
      VALUES(v_order.id,v_product.id,v_product.title,'pdf',coalesce(v_product.cover_url,''),1,v_price,v_price,0.10,v_fee,v_price-v_fee);
    v_created := true;
  END IF;

  -- Existing v1 function checks exact amount, currency, order state, original items and reference uniqueness.
  PERFORM public.admin_author_store_pdf_manual_confirm_v1(v_order.id,p_buyer_id,v_reference,p_amount,p_paid_at,p_admin_id,p_admin_email,p_reason);
  INSERT INTO public.author_store_reader_downloads (buyer_id,author_page_id,product_id,order_id,order_number,title,cover_url,pdf_file_url,pdf_file_name,access_rule)
    VALUES(p_buyer_id,coalesce(v_product.author_page_id,v_order.author_page_id),p_product_id,v_order.id,v_order.order_id,
      coalesce(v_product.title,''),coalesce(v_product.cover_url,''),coalesce(v_product.pdf_file_url,''),coalesce(nullif(v_product.pdf_file_name,''),v_product.title||'.pdf','download.pdf'),coalesce(v_product.access_rule,'download'));
  UPDATE public.author_store_orders SET status='confirmed',order_status='confirmed',pdf_unlock_status='unlocked',pdf_unlock_count=1,
    pdf_unlocked_at=now(),confirmed_at=coalesce(confirmed_at,now()),updated_at=now() WHERE id=v_order.id AND payment_status='paid';
  IF NOT FOUND THEN RAISE EXCEPTION 'Order confirmation failed'; END IF;
  UPDATE public.author_store_pdf_recovery_jobs SET status='completed',locked_until=NULL,last_result='purchased',last_error=NULL,updated_at=now() WHERE order_id=v_order.id;
  INSERT INTO public.author_store_pdf_recovery_actions(order_id,order_number,buyer_id,source,result,payment_status_before,pdf_status_before,admin_id,admin_email,reason)
    VALUES(v_order.id,v_order.order_id,p_buyer_id,'admin','purchased','pending',coalesce(v_order.pdf_unlock_status,'pending'),p_admin_id,p_admin_email,p_reason);
  RETURN jsonb_build_object('ok',true,'order_id',v_order.order_id,'order_row_id',v_order.id,'created_order',v_created,'state','purchased');
END;
$$;
REVOKE ALL ON FUNCTION public.admin_pdf_manual_release_v2(uuid,uuid,text,numeric,timestamptz,text,text,text) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_pdf_manual_release_v2(uuid,uuid,text,numeric,timestamptz,text,text,text) TO service_role;
COMMIT;
