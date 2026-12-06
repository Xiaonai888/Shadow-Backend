-- Isolated STAGING ONLY. Install with the seller policy disabled. No real
-- refund is initiated by this file. The internal reversal must be called by
-- the verified canonical refund transaction, with author/platform reconciliation.
-- Existing referral recovery, reserved withdrawals and reader wallet stay intact.
BEGIN;
DO $install$
BEGIN
 IF current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN
  RAISE NOTICE 'SKIPPED_STAGING_ONLY'; RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.shadow_seller_policy_v1 WHERE id=1 AND NOT enabled)
 OR to_regprocedure('public.shadow_seller_reverse_settlement_v1(text,text,text,numeric)') IS NULL
 OR to_regprocedure('public.shadow_referral_apply_ledger_v1(uuid,text,text,numeric,numeric)') IS NULL
 OR to_regprocedure('public.shadow_seller_wallet_reversal_delta_v1(numeric,numeric,numeric,numeric,numeric)') IS NULL
 OR to_regprocedure('public.shadow_seller_finance_overview_v1(uuid)') IS NULL
 THEN RAISE EXCEPTION 'SELLER_RECOVERY_PREREQUISITES'; END IF;

 -- A wallet reversal records the FULL obligation at the original conversion
 -- rate. The debt records track only its actual collections. No negative wallet.
 CREATE TABLE IF NOT EXISTS public.shadow_seller_recovery_v1 (
  reversal_id uuid PRIMARY KEY REFERENCES public.shadow_seller_wallet_reversals_v1(reversal_id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.shadow_referral_wallets_v1(user_id) ON DELETE RESTRICT,
  owed_diamonds numeric(24,8) NOT NULL CHECK(owed_diamonds>0 AND owed_diamonds<'Infinity'::numeric),
  recovered_diamonds numeric(24,8) NOT NULL DEFAULT 0 CHECK(recovered_diamonds BETWEEN 0 AND owed_diamonds),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
 );
 CREATE INDEX IF NOT EXISTS shadow_seller_recovery_open_v1 ON public.shadow_seller_recovery_v1(user_id,created_at,reversal_id) WHERE recovered_diamonds<owed_diamonds;
 CREATE TABLE IF NOT EXISTS public.shadow_seller_recovery_collections_v1 (
  reversal_id uuid NOT NULL REFERENCES public.shadow_seller_recovery_v1(reversal_id) ON DELETE RESTRICT,
  prior_recovered numeric(24,8) NOT NULL CHECK(prior_recovered>=0 AND prior_recovered<'Infinity'::numeric),
  collected_diamonds numeric(24,8) NOT NULL CHECK(collected_diamonds>0 AND collected_diamonds<'Infinity'::numeric),
  ledger_source_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(reversal_id,prior_recovered),
  CHECK(ledger_source_key=CASE WHEN prior_recovered=0 THEN 'seller:reversal:'||reversal_id::text ELSE 'seller:reversal:'||reversal_id::text||':recovery:'||prior_recovered::text END)
 );
 ALTER TABLE public.shadow_seller_recovery_v1 ENABLE ROW LEVEL SECURITY;
 ALTER TABLE public.shadow_seller_recovery_v1 FORCE ROW LEVEL SECURITY;
 ALTER TABLE public.shadow_seller_recovery_collections_v1 ENABLE ROW LEVEL SECURITY;
 ALTER TABLE public.shadow_seller_recovery_collections_v1 FORCE ROW LEVEL SECURITY;
 REVOKE ALL ON TABLE public.shadow_seller_recovery_v1,public.shadow_seller_recovery_collections_v1 FROM PUBLIC,anon,authenticated,service_role;

 CREATE OR REPLACE FUNCTION public.shadow_seller_collect_recovery_v1(p_user uuid)
 RETURNS numeric LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 DECLARE w public.shadow_referral_wallets_v1%ROWTYPE; d public.shadow_seller_recovery_v1%ROWTYPE;
  v_available numeric; v_take numeric; v_total numeric:=0; v_key text;
 BEGIN
  IF p_user IS NULL THEN RAISE EXCEPTION 'SELLER_RECOVERY_USER_REQUIRED'; END IF;
  SELECT * INTO w FROM public.shadow_referral_wallets_v1 WHERE user_id=p_user FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  v_available:=w.balance_diamonds-w.reserved_diamonds;
  FOR d IN SELECT * FROM public.shadow_seller_recovery_v1 WHERE user_id=p_user AND recovered_diamonds<owed_diamonds ORDER BY created_at,reversal_id LIMIT 100 FOR UPDATE LOOP
   EXIT WHEN v_available<=0;
   v_take:=least(v_available,d.owed_diamonds-d.recovered_diamonds);
   v_key:=CASE WHEN d.recovered_diamonds=0 THEN 'seller:reversal:'||d.reversal_id::text ELSE 'seller:reversal:'||d.reversal_id::text||':recovery:'||d.recovered_diamonds::text END;
   -- Wallet is already locked. Any inconsistent replay is a hard error, not
   -- an additional debit. Collection and its journal commit together.
   IF EXISTS(SELECT 1 FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=p_user AND l.event_kind='commission_reversal' AND l.source_key=v_key)
   THEN RAISE EXCEPTION 'SELLER_RECOVERY_DUPLICATE_LEDGER'; END IF;
   PERFORM public.shadow_referral_apply_ledger_v1(p_user,'commission_reversal',v_key,-v_take,0);
   INSERT INTO public.shadow_seller_recovery_collections_v1(reversal_id,prior_recovered,collected_diamonds,ledger_source_key)
   VALUES(d.reversal_id,d.recovered_diamonds,v_take,v_key);
   UPDATE public.shadow_seller_recovery_v1 SET recovered_diamonds=recovered_diamonds+v_take,updated_at=clock_timestamp() WHERE reversal_id=d.reversal_id;
   v_total:=v_total+v_take; v_available:=v_available-v_take;
  END LOOP;
  RETURN v_total;
 END; $fn$;

 -- Validate either a legacy fully recovered reversal or a new debt-backed
 -- reversal. The wallet journal remains authoritative, including on retries.
 CREATE OR REPLACE FUNCTION public.shadow_seller_check_recovery_v1(p_reversal uuid,p_user uuid,p_expected numeric)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 DECLARE d public.shadow_seller_recovery_v1%ROWTYPE; v_sum numeric;
 BEGIN
  SELECT * INTO d FROM public.shadow_seller_recovery_v1 WHERE reversal_id=p_reversal;
  IF NOT FOUND THEN
   RETURN p_expected=0 OR EXISTS(SELECT 1 FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=p_user AND l.event_kind='commission_reversal' AND l.source_key='seller:reversal:'||p_reversal::text AND l.balance_delta=-p_expected AND l.reserved_delta=0);
  END IF;
  IF d.user_id IS DISTINCT FROM p_user OR d.owed_diamonds IS DISTINCT FROM p_expected THEN RETURN false; END IF;
  SELECT coalesce(sum(collected_diamonds),0) INTO v_sum FROM public.shadow_seller_recovery_collections_v1 WHERE reversal_id=p_reversal;
  IF v_sum IS DISTINCT FROM d.recovered_diamonds OR EXISTS(
   SELECT 1 FROM public.shadow_seller_recovery_collections_v1 x
   WHERE x.reversal_id=p_reversal AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=p_user AND l.event_kind='commission_reversal' AND l.source_key=x.ledger_source_key AND l.balance_delta=-x.collected_diamonds AND l.reserved_delta=0)) THEN RETURN false; END IF;
  RETURN true;
 END; $fn$;

 -- Keep the existing private SQL 22 signature. No independent HTTP RPC.
 -- A verified refund must still reconcile its original source in this same
 -- transaction. A return value is accounting evidence, not a bank refund.
 CREATE OR REPLACE FUNCTION public.shadow_seller_reverse_settlement_v1(p_kind text,p_source_key text,p_refund_key text,p_refunded_paid numeric)
 RETURNS TABLE(native_reversal numeric,wallet_diamonds numeric,new_reversal boolean)
 LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 DECLARE c public.shadow_seller_commissions_v1%ROWTYPE; w public.shadow_seller_wallet_credits_v1%ROWTYPE;
  r public.shadow_seller_commission_reversals_v1%ROWTYPE; m public.shadow_seller_wallet_reversals_v1%ROWTYPE;
  v_prior_paid numeric; v_prior_diamonds numeric; v_delta numeric; v_key text;
 BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('episode','pdf') OR p_source_key IS NULL OR char_length(p_source_key) NOT BETWEEN 1 AND 250 OR p_source_key<>btrim(p_source_key)
  OR p_refund_key IS NULL OR char_length(p_refund_key) NOT BETWEEN 1 AND 250 OR p_refund_key<>btrim(p_refund_key)
  OR p_refunded_paid IS NULL OR p_refunded_paid::text IN ('NaN','Infinity','-Infinity') OR p_refunded_paid<=0 OR p_refunded_paid<>round(p_refunded_paid,4)
  OR (p_kind='pdf' AND p_refunded_paid<>round(p_refunded_paid,2)) THEN RAISE EXCEPTION 'SELLER_REFUND_INVALID'; END IF;
  IF p_kind='episode' THEN PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_unlock:'||p_source_key,0));
  ELSE PERFORM pg_advisory_xact_lock(hashtextextended('shadow_seller_pdf:'||p_source_key,0)); END IF;
  SELECT * INTO c FROM public.shadow_seller_commissions_v1 x WHERE x.sale_kind=p_kind AND x.source_key=p_source_key FOR UPDATE;
  IF NOT FOUND THEN
   IF EXISTS(SELECT 1 FROM public.shadow_seller_commission_reversals_v1 x WHERE x.refund_source_key=p_refund_key) THEN RAISE EXCEPTION 'SELLER_REFUND_REPLAY_MISMATCH'; END IF;
   RETURN QUERY SELECT 0::numeric,0::numeric,false; RETURN;
  END IF;
  SELECT * INTO STRICT w FROM public.shadow_seller_wallet_credits_v1 x WHERE x.commission_id=c.id;
  IF w.seller_user_id IS DISTINCT FROM c.seller_user_id OR w.currency IS DISTINCT FROM c.currency
  OR NOT EXISTS(SELECT 1 FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=w.seller_user_id AND l.event_kind='commission' AND l.source_key=w.ledger_source_key AND l.balance_delta=w.credited_diamonds AND l.reserved_delta=0) THEN RAISE EXCEPTION 'SELLER_WALLET_CREDIT_MISMATCH'; END IF;
  -- Lock order: original commission, then shared wallet, then recovery rows.
  PERFORM 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=c.seller_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_WALLET_NOT_FOUND'; END IF;
  SELECT * INTO r FROM public.shadow_seller_commission_reversals_v1 x WHERE x.refund_source_key=p_refund_key;
  IF FOUND THEN
   IF r.commission_id<>c.id OR r.refunded_paid_amount<>p_refunded_paid THEN RAISE EXCEPTION 'SELLER_REFUND_REPLAY_MISMATCH'; END IF;
   SELECT * INTO STRICT m FROM public.shadow_seller_wallet_reversals_v1 x WHERE x.reversal_id=r.id AND x.commission_id=c.id;
   IF NOT public.shadow_seller_check_recovery_v1(r.id,c.seller_user_id,m.reversed_diamonds) THEN RAISE EXCEPTION 'SELLER_REFUND_LEDGER_MISMATCH'; END IF;
   RETURN QUERY SELECT r.reversed_commission_amount,m.reversed_diamonds,false; RETURN;
  END IF;
  IF EXISTS(SELECT 1 FROM public.shadow_seller_commission_reversals_v1 x LEFT JOIN public.shadow_seller_wallet_reversals_v1 y ON y.reversal_id=x.id AND y.commission_id=x.commission_id
   WHERE x.commission_id=c.id AND (y.reversal_id IS NULL OR NOT public.shadow_seller_check_recovery_v1(x.id,c.seller_user_id,y.reversed_diamonds))) THEN RAISE EXCEPTION 'SELLER_REFUND_LEDGER_MISSING'; END IF;
  SELECT coalesce(sum(x.refunded_paid_amount),0),coalesce(sum(y.reversed_diamonds),0) INTO v_prior_paid,v_prior_diamonds
   FROM public.shadow_seller_commission_reversals_v1 x JOIN public.shadow_seller_wallet_reversals_v1 y ON y.reversal_id=x.id AND y.commission_id=x.commission_id WHERE x.commission_id=c.id;
  v_delta:=public.shadow_seller_wallet_reversal_delta_v1(w.credited_diamonds,c.paid_amount,v_prior_paid,p_refunded_paid,v_prior_diamonds);
  INSERT INTO public.shadow_seller_commission_reversals_v1(commission_id,refund_source_key,refunded_paid_amount) VALUES(c.id,p_refund_key,p_refunded_paid) RETURNING * INTO r;
  v_key:='seller:reversal:'||r.id::text;
  INSERT INTO public.shadow_seller_wallet_reversals_v1(reversal_id,commission_id,ledger_source_key,reversed_diamonds) VALUES(r.id,c.id,v_key,v_delta);
  IF v_delta>0 THEN
   INSERT INTO public.shadow_seller_recovery_v1(reversal_id,user_id,owed_diamonds) VALUES(r.id,c.seller_user_id,v_delta);
   PERFORM public.shadow_seller_collect_recovery_v1(c.seller_user_id);
  END IF;
  RETURN QUERY SELECT r.reversed_commission_amount,v_delta,true;
 END; $fn$;

 -- Use separate seller guards; never replace the existing referral guards.
 CREATE OR REPLACE FUNCTION public.shadow_seller_recovery_ledger_guard_v1()
 RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 BEGIN
  IF NEW.event_kind IN ('transfer','withdrawal_reserve') THEN
   PERFORM 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=NEW.user_id FOR UPDATE;
   IF EXISTS(SELECT 1 FROM public.shadow_seller_recovery_v1 WHERE user_id=NEW.user_id AND recovered_diamonds<owed_diamonds) THEN RAISE EXCEPTION 'SELLER_RECOVERY_PENDING'; END IF;
  END IF;
  RETURN NEW;
 END; $fn$;
 CREATE OR REPLACE FUNCTION public.shadow_seller_recovery_credit_trigger_v1()
 RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 BEGIN
  IF NEW.balance_diamonds-NEW.reserved_diamonds>OLD.balance_diamonds-OLD.reserved_diamonds THEN
   PERFORM public.shadow_seller_collect_recovery_v1(NEW.user_id);
  END IF;
  RETURN NULL;
 END; $fn$;
 CREATE OR REPLACE FUNCTION public.shadow_seller_recovery_payment_guard_v1()
 RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 BEGIN
  IF NEW.status='processing' AND OLD.status='pending' AND EXISTS(SELECT 1 FROM public.shadow_seller_recovery_v1 WHERE user_id=NEW.user_id AND recovered_diamonds<owed_diamonds) THEN RAISE EXCEPTION 'SELLER_RECOVERY_PENDING'; END IF;
  RETURN NEW;
 END; $fn$;
 DROP TRIGGER IF EXISTS shadow_seller_recovery_ledger_guard_v1 ON public.shadow_referral_ledger_v1;
 CREATE TRIGGER shadow_seller_recovery_ledger_guard_v1 BEFORE INSERT ON public.shadow_referral_ledger_v1 FOR EACH ROW EXECUTE FUNCTION public.shadow_seller_recovery_ledger_guard_v1();
 DROP TRIGGER IF EXISTS shadow_seller_recovery_credit_v1 ON public.shadow_referral_wallets_v1;
 CREATE TRIGGER shadow_seller_recovery_credit_v1 AFTER UPDATE OF balance_diamonds,reserved_diamonds ON public.shadow_referral_wallets_v1 FOR EACH ROW WHEN (NEW.balance_diamonds-NEW.reserved_diamonds>OLD.balance_diamonds-OLD.reserved_diamonds) EXECUTE FUNCTION public.shadow_seller_recovery_credit_trigger_v1();
 DROP TRIGGER IF EXISTS shadow_seller_recovery_payment_guard_v1 ON public.shadow_referral_withdrawal_requests_v1;
 CREATE TRIGGER shadow_seller_recovery_payment_guard_v1 BEFORE UPDATE OF status ON public.shadow_referral_withdrawal_requests_v1 FOR EACH ROW EXECUTE FUNCTION public.shadow_seller_recovery_payment_guard_v1();

 -- Same finance response shape, but exclude all seller repayment chunks from
 -- the referral-only earnings figure. An open debt blocks available spend.
 CREATE OR REPLACE FUNCTION public.shadow_seller_finance_overview_v1(p_user uuid)
 RETURNS TABLE(balance_diamonds numeric,reserved_diamonds numeric,available_diamonds numeric,seller_net_diamonds numeric,referral_net_diamonds numeric,episode_net_diamonds numeric,pdf_net_usd numeric)
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 WITH seller AS (
 SELECT coalesce(sum(w.credited_diamonds-coalesce(r.diamonds,0)),0) net,
 coalesce(sum(c.commission_amount-coalesce(r.native,0)) FILTER(WHERE c.sale_kind='episode'),0) episode,
 coalesce(sum(c.commission_amount-coalesce(r.native,0)) FILTER(WHERE c.sale_kind='pdf'),0) pdf
 FROM public.shadow_seller_wallet_credits_v1 w JOIN public.shadow_seller_commissions_v1 c ON c.id=w.commission_id
 LEFT JOIN LATERAL (SELECT sum(m.reversed_diamonds) diamonds,sum(x.reversed_commission_amount) native FROM public.shadow_seller_wallet_reversals_v1 m JOIN public.shadow_seller_commission_reversals_v1 x ON x.id=m.reversal_id WHERE m.commission_id=w.commission_id) r ON true
 WHERE w.seller_user_id=p_user
 ), ref AS (
 SELECT coalesce(sum(l.balance_delta),0) net FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=p_user AND l.event_kind IN ('commission','commission_reversal')
 AND NOT EXISTS(SELECT 1 FROM public.shadow_seller_wallet_credits_v1 c WHERE c.ledger_source_key=l.source_key AND c.seller_user_id=l.user_id AND l.event_kind='commission')
 AND NOT EXISTS(SELECT 1 FROM public.shadow_seller_wallet_reversals_v1 r JOIN public.shadow_seller_wallet_credits_v1 c ON c.commission_id=r.commission_id WHERE r.ledger_source_key=l.source_key AND c.seller_user_id=l.user_id AND l.event_kind='commission_reversal')
 AND NOT EXISTS(SELECT 1 FROM public.shadow_seller_recovery_collections_v1 x JOIN public.shadow_seller_recovery_v1 d ON d.reversal_id=x.reversal_id WHERE x.ledger_source_key=l.source_key AND d.user_id=l.user_id AND l.event_kind='commission_reversal')
 )
 SELECT coalesce(w.balance_diamonds,0),coalesce(w.reserved_diamonds,0),CASE WHEN EXISTS(SELECT 1 FROM public.shadow_seller_recovery_v1 d WHERE d.user_id=p_user AND d.recovered_diamonds<d.owed_diamonds) THEN 0::numeric ELSE coalesce(w.balance_diamonds-w.reserved_diamonds,0) END,s.net,r.net,s.episode,s.pdf
 FROM seller s CROSS JOIN ref r LEFT JOIN public.shadow_referral_wallets_v1 w ON w.user_id=p_user;
 $fn$;
 REVOKE ALL ON FUNCTION public.shadow_seller_collect_recovery_v1(uuid),public.shadow_seller_check_recovery_v1(uuid,uuid,numeric),public.shadow_seller_reverse_settlement_v1(text,text,text,numeric),public.shadow_seller_recovery_ledger_guard_v1(),public.shadow_seller_recovery_credit_trigger_v1(),public.shadow_seller_recovery_payment_guard_v1(),public.shadow_seller_finance_overview_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
END;
$install$;
COMMIT;
SELECT 'SQL 74' AS item, CASE WHEN current_setting('shadow.seller_pdf_staging',true) IS DISTINCT FROM 'on'
 OR current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN 'SKIPPED_STAGING_ONLY'
 WHEN to_regclass('public.shadow_seller_recovery_v1') IS NOT NULL AND to_regprocedure('public.shadow_seller_check_recovery_v1(uuid,uuid,numeric)') IS NOT NULL THEN 'INSTALLED_STAGING' ELSE 'REVIEW' END AS status;
