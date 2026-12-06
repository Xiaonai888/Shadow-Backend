-- Batch 56. Isolated STAGING ONLY; install after 72. These two narrow hooks
-- run in the existing verified payment transactions. No old RPC replacement,
-- no independent HTTP settlement, no historical replay, no production activation.
BEGIN;
DO $install$
BEGIN
 IF current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN
  RAISE NOTICE 'SKIPPED_STAGING_ONLY'; RETURN;
 END IF;
 IF to_regclass('public.shadow_binance_purchase_orders') IS NULL
 OR to_regclass('public.binance_usdt_alert_transactions') IS NULL
 OR to_regclass('public.shadow_binance_payment_claims') IS NULL
 OR to_regclass('public.author_store_orders') IS NULL
 OR to_regclass('public.author_store_order_items') IS NULL
 OR to_regclass('public.author_store_reader_downloads') IS NULL
 OR to_regclass('public.author_store_pdf_manual_settlements') IS NULL
 OR to_regclass('public.shadow_seller_policy_v1') IS NULL THEN
  RAISE EXCEPTION 'SELLER_PDF_PROVIDER_HOOK_TABLES_MISSING';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled)
 OR to_regprocedure('public.shadow_seller_pdf_apply_verified_provider_v3(uuid,timestamptz)') IS NULL
 OR to_regprocedure('public.auto_fulfill_shadow_binance_pdf_v1(integer)') IS NULL
 OR to_regprocedure('public.admin_author_store_pdf_manual_confirm_v1(uuid,uuid,text,numeric,timestamptz,text,text,text)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid=to_regclass('public.shadow_binance_purchase_orders')
  AND t.tgname='shadow_binance_purchase_order_guard_v1' AND t.tgenabled IN ('O','A') AND NOT t.tgisinternal
  AND t.tgfoid=to_regprocedure('public.guard_shadow_binance_purchase_order_v1()'))
 THEN RAISE EXCEPTION 'SELLER_PDF_PROVIDER_HOOK_PREREQUISITES'; END IF;

 CREATE OR REPLACE FUNCTION public.shadow_seller_pdf_binance_fulfilled_hook_v3()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 DECLARE o public.author_store_orders%ROWTYPE; r public.binance_usdt_alert_transactions%ROWTYPE; v_paid_at timestamptz;
 BEGIN
  IF TG_OP<>'UPDATE' OR TG_RELID IS DISTINCT FROM to_regclass('public.shadow_binance_purchase_orders') THEN RAISE EXCEPTION 'SELLER_PDF_INVALID_HOOK'; END IF;
  IF NEW.purchase_kind IS DISTINCT FROM 'pdf' OR NEW.status IS DISTINCT FROM 'fulfilled' OR OLD.status NOT IN ('waiting_payment','pending_review') THEN RETURN NEW; END IF;
  -- An existing provider BEFORE trigger independently checks the official
  -- receipt, payer UID, amount, receiver and global claim. Recheck the claim
  -- and order identity here; never trust a status or client payment reference alone.
  SELECT * INTO STRICT o FROM public.author_store_orders WHERE id=(NEW.purchase_snapshot->>'author_order_id')::uuid FOR UPDATE;
  IF o.request_payload->'checkout_attribution'->'seller_funding_snapshot_v3' IS NULL THEN RETURN NEW; END IF;
  IF o.buyer_id IS DISTINCT FROM NEW.user_id OR o.author_page_id::text IS DISTINCT FROM NEW.purchase_snapshot->>'author_page_id'
   OR o.request_payload->>'payment_method' IS DISTINCT FROM 'binance_personal_pay'
   OR o.request_payload->>'binance_purchase_id' IS DISTINCT FROM NEW.id::text
   OR o.payment_status IS DISTINCT FROM 'paid' OR o.status IS DISTINCT FROM 'confirmed'
   OR o.total_usd IS DISTINCT FROM NEW.payable_usd OR o.author_income_usd IS DISTINCT FROM NEW.author_income_usd
   OR o.pdf_unlock_status IS DISTINCT FROM 'unlocked' OR o.paid_at IS DISTINCT FROM NEW.fulfilled_at
   OR NEW.verified_transaction_id IS NULL OR NEW.verified_at IS NULL OR NEW.fulfilled_at IS NULL
   OR NOT EXISTS(SELECT 1 FROM public.shadow_binance_payment_claims c WHERE c.provider='binance'
    AND upper(btrim(c.transaction_id))=upper(btrim(NEW.verified_transaction_id)) AND c.user_id=NEW.user_id
    AND c.purchase_kind='pdf' AND c.fulfillment_key=NEW.fulfillment_key)
   THEN RAISE EXCEPTION 'SELLER_PDF_BINANCE_PROOF_MISMATCH'; END IF;
  SELECT * INTO STRICT r FROM public.binance_usdt_alert_transactions WHERE transaction_id=NEW.verified_transaction_id;
  IF r.currency IS DISTINCT FROM 'USDT' OR r.amount IS DISTINCT FROM NEW.amount_usdt
   OR r.receiver_uid IS DISTINCT FROM NEW.receiver_uid OR r.order_type NOT IN ('PAY','C2C')
   OR r.transaction_time_ms IS NULL THEN RAISE EXCEPTION 'SELLER_PDF_BINANCE_RECEIPT_MISMATCH'; END IF;
  v_paid_at:=to_timestamp(r.transaction_time_ms::double precision/1000);
  IF EXISTS(SELECT 1 FROM public.author_store_order_items i WHERE i.order_id=o.id AND NOT EXISTS(
   SELECT 1 FROM public.author_store_reader_downloads d WHERE d.buyer_id=o.buyer_id AND d.product_id=i.product_id AND d.order_id=o.id))
   THEN RAISE EXCEPTION 'SELLER_PDF_BINANCE_GRANT_MISMATCH'; END IF;
  -- Do not change immutable Binance purchase_snapshot or author_income_usd.
  -- They are the original checkout allocation; final author earnings live on
  -- author_store_orders/items and the seller journal.
  PERFORM public.shadow_seller_pdf_apply_verified_provider_v3(o.id,v_paid_at);
  RETURN NEW;
 END; $fn$;
 REVOKE ALL ON FUNCTION public.shadow_seller_pdf_binance_fulfilled_hook_v3() FROM PUBLIC,anon,authenticated,service_role;
 DROP TRIGGER IF EXISTS shadow_seller_pdf_binance_fulfilled_v3 ON public.shadow_binance_purchase_orders;
 CREATE TRIGGER shadow_seller_pdf_binance_fulfilled_v3 AFTER UPDATE OF status ON public.shadow_binance_purchase_orders
 FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status='fulfilled' AND NEW.purchase_kind='pdf')
 EXECUTE FUNCTION public.shadow_seller_pdf_binance_fulfilled_hook_v3();

 CREATE OR REPLACE FUNCTION public.shadow_seller_pdf_manual_paid_hook_v3()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 DECLARE m public.author_store_pdf_manual_settlements%ROWTYPE;
 BEGIN
  IF TG_OP<>'UPDATE' OR TG_RELID IS DISTINCT FROM to_regclass('public.author_store_orders') THEN RAISE EXCEPTION 'SELLER_PDF_INVALID_HOOK'; END IF;
  IF OLD.payment_status IS DISTINCT FROM 'pending' OR NEW.payment_status IS DISTINCT FROM 'paid' THEN RETURN NEW; END IF;
  IF NEW.request_payload->'checkout_attribution'->'seller_funding_snapshot_v3' IS NULL THEN RETURN NEW; END IF;
  -- The existing service-only manual-confirm RPC inserts this evidence before
  -- its paid UPDATE. No evidence means another payment path; leave it alone.
  SELECT * INTO m FROM public.author_store_pdf_manual_settlements WHERE order_id=NEW.id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF NEW.buyer_id IS DISTINCT FROM m.buyer_id OR NEW.total_usd IS DISTINCT FROM m.verified_amount_usd
   OR NEW.paid_at IS DISTINCT FROM m.bank_paid_at OR NEW.aba_transaction_id IS DISTINCT FROM m.bank_reference
   OR NEW.status IS DISTINCT FROM 'under_review' OR NEW.order_status IS DISTINCT FROM 'under_review'
   OR NEW.currency IS DISTINCT FROM 'USD' OR coalesce(NEW.request_payload->>'payment_method','') ILIKE '%binance%'
   OR NEW.request_payload ? 'binance_purchase_id' OR m.bank_paid_at IS NULL
   THEN RAISE EXCEPTION 'SELLER_PDF_MANUAL_PROOF_MISMATCH'; END IF;
  PERFORM public.shadow_seller_pdf_apply_verified_provider_v3(NEW.id,m.bank_paid_at);
  RETURN NEW;
 END; $fn$;
 REVOKE ALL ON FUNCTION public.shadow_seller_pdf_manual_paid_hook_v3() FROM PUBLIC,anon,authenticated,service_role;
 DROP TRIGGER IF EXISTS shadow_seller_pdf_manual_paid_v3 ON public.author_store_orders;
 CREATE TRIGGER shadow_seller_pdf_manual_paid_v3 AFTER UPDATE OF payment_status ON public.author_store_orders
 FOR EACH ROW WHEN (OLD.payment_status='pending' AND NEW.payment_status='paid')
 EXECUTE FUNCTION public.shadow_seller_pdf_manual_paid_hook_v3();
END;
$install$;
COMMIT;
SELECT 'SQL 73' AS item, CASE WHEN current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN 'SKIPPED_STAGING_ONLY'
 WHEN EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.shadow_binance_purchase_orders') AND tgname='shadow_seller_pdf_binance_fulfilled_v3' AND tgenabled IN ('O','A'))
 AND EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.author_store_orders') AND tgname='shadow_seller_pdf_manual_paid_v3' AND tgenabled IN ('O','A')) THEN 'INSTALLED_STAGING' ELSE 'REVIEW' END AS status,
 CASE WHEN to_regclass('public.shadow_binance_purchase_orders') IS NULL THEN 'MISSING' ELSE 'EXISTS' END AS binance_orders_table;
