-- Isolated STAGING ONLY. Exact author-store withdrawal reservation check.
-- The existing API still authenticates the author, chooses the verified payment
-- method, validates the minimum $10, and inserts its existing request row.
-- No new payout endpoint, payment, balance table or historical mutation.
-- The guard serializes increases in committed withdrawal liability by author.
-- A separately verified refund transaction must still reconcile paid orders,
-- physical holds and any pre-existing withdrawal liability.
BEGIN;
DO $install$
BEGIN
 IF current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN
  RAISE NOTICE 'SKIPPED_STAGING_ONLY'; RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled)
 OR to_regclass('public.author_store_withdrawal_requests') IS NULL
 OR to_regclass('public.author_store_book_payment_holds') IS NULL
 OR to_regclass('public.author_store_orders') IS NULL
 OR to_regclass('public.author_pages') IS NULL
 THEN RAISE EXCEPTION 'SELLER_AUTHOR_WITHDRAWAL_PREREQUISITES'; END IF;
 IF (SELECT count(*) FROM pg_attribute a WHERE a.attrelid='public.author_store_orders'::regclass
 AND a.attname IN ('author_income_usd','delivery_fee_usd') AND a.attnum>0 AND NOT a.attisdropped AND a.atttypid='numeric'::regtype AND a.atttypmod=-1)<>2
 THEN RAISE EXCEPTION 'SELLER_AUTHOR_EXACT_MONEY_COLUMNS_REQUIRED'; END IF;

 CREATE OR REPLACE FUNCTION public.shadow_seller_author_store_withdrawal_guard_v1()
 RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 DECLARE v_income numeric; v_liability numeric; v_hold numeric; v_available numeric;
 BEGIN
  IF TG_RELID<>'public.author_store_withdrawal_requests'::regclass OR TG_OP NOT IN ('INSERT','UPDATE') THEN RAISE EXCEPTION 'SELLER_AUTHOR_WITHDRAWAL_INVALID_HOOK'; END IF;
  IF NEW.status NOT IN ('in_review','approved','paid') THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN
   -- Existing reserved amount changing from in_review to approved or paid
   -- must not be reserved again. Same-amount administrative updates remain
   -- unaffected. Do not move a reserved payment between accounts.
   IF OLD.status IN ('in_review','approved','paid') THEN
    IF NEW.author_page_id IS DISTINCT FROM OLD.author_page_id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'SELLER_AUTHOR_WITHDRAWAL_IDENTITY_IMMUTABLE'; END IF;
    IF NEW.amount_usd<=OLD.amount_usd THEN RETURN NEW; END IF;
   END IF;
  END IF;
  IF NEW.id IS NULL OR NEW.user_id IS NULL OR NEW.author_page_id IS NULL OR NEW.amount_usd IS NULL
  OR NEW.amount_usd::text IN ('NaN','Infinity','-Infinity') OR NEW.amount_usd<10 OR NEW.amount_usd<>round(NEW.amount_usd,2)
  THEN RAISE EXCEPTION 'SELLER_AUTHOR_WITHDRAWAL_INVALID_AMOUNT'; END IF;
  -- The VOLATILE trigger uses a new read-committed snapshot after the lock.
  -- Do not allow a stale repeatable-read snapshot to bypass the balance check.
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN RAISE EXCEPTION 'SELLER_AUTHOR_WITHDRAWAL_READ_COMMITTED_REQUIRED'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('shadow_author_store_withdrawal:'||NEW.author_page_id::text,0));
  IF NOT EXISTS(SELECT 1 FROM public.author_pages p WHERE p.id=NEW.author_page_id AND p.user_id=NEW.user_id) THEN RAISE EXCEPTION 'SELLER_AUTHOR_WITHDRAWAL_OWNER_MISMATCH'; END IF;
  -- Use one coherent snapshot, retaining the existing controller's paid-order,
  -- committed-request and physical-hold balance rules. Never round individual
  -- PDF sales. Any real refund must be reconciled at its source, not inferred
  -- solely from an order label in this withdrawal trigger.
  SELECT
   (SELECT coalesce(sum(coalesce(o.author_income_usd,0)+coalesce(o.delivery_fee_usd,0)),0)
    FROM public.author_store_orders o WHERE o.author_page_id=NEW.author_page_id AND o.payment_status='paid'),
   (SELECT coalesce(sum(w.amount_usd),0) FROM public.author_store_withdrawal_requests w
    WHERE w.author_page_id=NEW.author_page_id AND w.user_id=NEW.user_id AND w.id<>NEW.id AND w.status IN ('in_review','approved','paid')),
   (SELECT coalesce(sum(h.held_amount_cents::numeric),0)/100 FROM public.author_store_book_payment_holds h
    WHERE h.author_page_id=NEW.author_page_id AND h.status IN ('awaiting_reader','under_review'))
  INTO v_income,v_liability,v_hold;
  IF v_income::text IN ('NaN','Infinity','-Infinity') OR v_liability::text IN ('NaN','Infinity','-Infinity') OR v_hold::text IN ('NaN','Infinity','-Infinity') OR v_liability<0 OR v_hold<0 THEN RAISE EXCEPTION 'SELLER_AUTHOR_WITHDRAWAL_BALANCE_INVALID'; END IF;
  -- Floor once at the withdrawal boundary; preserve any tenth-cent residual.
  v_available:=greatest(0,floor((v_income-v_liability-v_hold)*100)/100);
  IF NEW.amount_usd>v_available THEN RAISE EXCEPTION 'SELLER_AUTHOR_WITHDRAWAL_INSUFFICIENT_AVAILABLE_BALANCE'; END IF;
  RETURN NEW;
 END; $fn$;
 REVOKE ALL ON FUNCTION public.shadow_seller_author_store_withdrawal_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
 DROP TRIGGER IF EXISTS shadow_seller_author_store_withdrawal_guard_v1 ON public.author_store_withdrawal_requests;
 CREATE TRIGGER shadow_seller_author_store_withdrawal_guard_v1 BEFORE INSERT OR UPDATE OF status,amount_usd,author_page_id,user_id ON public.author_store_withdrawal_requests FOR EACH ROW EXECUTE FUNCTION public.shadow_seller_author_store_withdrawal_guard_v1();
END;
$install$;
COMMIT;
SELECT 'SQL 75' AS item, CASE WHEN current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN 'SKIPPED_STAGING_ONLY'
 WHEN EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.author_store_withdrawal_requests'::regclass AND tgname='shadow_seller_author_store_withdrawal_guard_v1' AND tgenabled IN ('O','A') AND NOT tgisinternal) THEN 'INSTALLED_STAGING' ELSE 'REVIEW' END AS status;
