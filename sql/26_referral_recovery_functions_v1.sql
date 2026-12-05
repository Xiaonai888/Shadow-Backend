-- Internal transaction-only functions. Replace the call site of the old refund
-- primitive in the eventual canonical refund adapter, not the old SQL file.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_collect_recovery_v1(p_user uuid)
RETURNS numeric LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE w public.shadow_referral_wallets_v1%ROWTYPE; d public.shadow_referral_recovery_v1%ROWTYPE;
 v_available numeric; v_take numeric; v_total numeric:=0; v_key text;
BEGIN
 IF p_user IS NULL THEN RAISE EXCEPTION 'REFERRAL_USER_REQUIRED'; END IF;
 SELECT * INTO w FROM public.shadow_referral_wallets_v1 WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 v_available:=w.balance_diamonds-w.reserved_diamonds;
 -- Bounded work; privileged caller may repeat when remaining debt exists.
 FOR d IN SELECT * FROM public.shadow_referral_recovery_v1 WHERE user_id=p_user
   AND recovered_diamonds<owed_diamonds ORDER BY created_at,reversal_id LIMIT 100 FOR UPDATE LOOP
  EXIT WHEN v_available<=0;
  v_take:=least(v_available,d.owed_diamonds-d.recovered_diamonds);
  v_key:='referral-recovery:'||d.reversal_id::text||':'||d.recovered_diamonds::text;
  PERFORM public.shadow_referral_apply_ledger_v1(p_user,'commission_reversal',v_key,-v_take,0);
  UPDATE public.shadow_referral_recovery_v1 SET recovered_diamonds=recovered_diamonds+v_take,updated_at=clock_timestamp()
    WHERE reversal_id=d.reversal_id;
  v_available:=v_available-v_take; v_total:=v_total+v_take;
 END LOOP;
 RETURN v_total;
END; $$;

CREATE OR REPLACE FUNCTION public.shadow_referral_reverse_with_recovery_v1(p_unlock_key text,p_refund_key text,p_refunded_paid_diamonds numeric)
RETURNS numeric LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE c public.shadow_referral_commissions_v1%ROWTYPE; r public.shadow_referral_commission_reversals_v1%ROWTYPE;
 v_referrer uuid; v_amount numeric; v_reversed numeric;
BEGIN
 IF p_unlock_key IS NULL OR length(p_unlock_key) NOT BETWEEN 1 AND 250 OR p_refund_key IS NULL OR length(p_refund_key) NOT BETWEEN 1 AND 250
 OR p_refunded_paid_diamonds IS NULL OR p_refunded_paid_diamonds::text IN ('NaN','Infinity','-Infinity')
 OR p_refunded_paid_diamonds<=0 OR p_refunded_paid_diamonds<>round(p_refunded_paid_diamonds,4)
 THEN RAISE EXCEPTION 'REFERRAL_REFUND_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_unlock:'||p_unlock_key,0));
 SELECT * INTO c FROM public.shadow_referral_commissions_v1 WHERE source_unlock_key=p_unlock_key FOR UPDATE;
 IF NOT FOUND THEN
  IF EXISTS(SELECT 1 FROM public.shadow_referral_commission_reversals_v1 WHERE refund_source_key=p_refund_key) THEN RAISE EXCEPTION 'REFERRAL_REFUND_REPLAY_MISMATCH'; END IF;
  RETURN 0;
 END IF;
 v_amount:=p_refunded_paid_diamonds*c.commission_bps/10000;
 SELECT * INTO r FROM public.shadow_referral_commission_reversals_v1 WHERE refund_source_key=p_refund_key;
 IF FOUND THEN
  IF r.commission_id<>c.id OR r.reversed_diamonds<>v_amount THEN RAISE EXCEPTION 'REFERRAL_REFUND_REPLAY_MISMATCH'; END IF;
  RETURN r.reversed_diamonds; -- already recorded; never reverse the original sale twice
 END IF;
 SELECT coalesce(sum(reversed_diamonds),0) INTO v_reversed FROM public.shadow_referral_commission_reversals_v1 WHERE commission_id=c.id;
 IF v_amount+v_reversed>c.commission_diamonds THEN RAISE EXCEPTION 'REFERRAL_REFUND_EXCEEDS_ORIGINAL'; END IF;
 SELECT referrer_id INTO STRICT v_referrer FROM public.shadow_referral_links_v1 WHERE reader_id=c.reader_id;
 PERFORM 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=v_referrer FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WALLET_NOT_FOUND'; END IF;
 INSERT INTO public.shadow_referral_commission_reversals_v1(commission_id,refund_source_key,reversed_diamonds)
 VALUES(c.id,p_refund_key,v_amount) RETURNING * INTO r;
 INSERT INTO public.shadow_referral_recovery_v1(reversal_id,user_id,owed_diamonds) VALUES(r.id,v_referrer,v_amount);
 PERFORM public.shadow_referral_collect_recovery_v1(v_referrer);
 RETURN v_amount;
END; $$;

-- Block fresh outgoing operations while debt exists. Ledger primitive locks
-- the wallet first; legacy transfer and reserve routines already use it.
CREATE OR REPLACE FUNCTION public.shadow_referral_recovery_ledger_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.event_kind IN ('transfer','withdrawal_reserve') THEN
  PERFORM 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=NEW.user_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.shadow_referral_recovery_v1 WHERE user_id=NEW.user_id AND recovered_diamonds<owed_diamonds)
  THEN RAISE EXCEPTION 'REFERRAL_RECOVERY_PENDING'; END IF;
 END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS shadow_referral_recovery_ledger_guard_v1 ON public.shadow_referral_ledger_v1;
CREATE TRIGGER shadow_referral_recovery_ledger_guard_v1 BEFORE INSERT ON public.shadow_referral_ledger_v1
 FOR EACH ROW EXECUTE FUNCTION public.shadow_referral_recovery_ledger_guard_v1();

-- Recover automatically when new available money appears (commission or release).
-- Collection decreases available balance, so nested updates never re-enter it.
CREATE OR REPLACE FUNCTION public.shadow_referral_recovery_credit_trigger_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.balance_diamonds-NEW.reserved_diamonds>OLD.balance_diamonds-OLD.reserved_diamonds THEN
  PERFORM public.shadow_referral_collect_recovery_v1(NEW.user_id);
 END IF;
 RETURN NULL;
END; $$;
DROP TRIGGER IF EXISTS shadow_referral_recovery_credit_v1 ON public.shadow_referral_wallets_v1;
CREATE TRIGGER shadow_referral_recovery_credit_v1 AFTER UPDATE OF balance_diamonds,reserved_diamonds ON public.shadow_referral_wallets_v1
 FOR EACH ROW WHEN(NEW.balance_diamonds-NEW.reserved_diamonds>OLD.balance_diamonds-OLD.reserved_diamonds)
 EXECUTE FUNCTION public.shadow_referral_recovery_credit_trigger_v1();

-- Pending requests may be cancelled/rejected. Already processing bank payments
-- must be independently reconciled, never silently cancelled or debited twice.
CREATE OR REPLACE FUNCTION public.shadow_referral_recovery_payment_guard_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.status='processing' AND OLD.status='pending' AND EXISTS(
 SELECT 1 FROM public.shadow_referral_recovery_v1 WHERE user_id=NEW.user_id AND recovered_diamonds<owed_diamonds)
 THEN RAISE EXCEPTION 'REFERRAL_RECOVERY_PENDING'; END IF;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS shadow_referral_recovery_payment_guard_v1 ON public.shadow_referral_withdrawal_requests_v1;
CREATE TRIGGER shadow_referral_recovery_payment_guard_v1 BEFORE UPDATE OF status ON public.shadow_referral_withdrawal_requests_v1
 FOR EACH ROW EXECUTE FUNCTION public.shadow_referral_recovery_payment_guard_v1();

-- Read adapter: do not expose debt as spendable or count it as net earnings.
-- Existing overview uses the ledger; subtract outstanding recovery from net earned.
-- If outgoing_blocked, UI must disable fresh outgoing operations even if a
-- bounded recovery batch left a positive available balance. Read the wallet
-- again after ledger mutation: the AFTER trigger can change its returned row.
CREATE OR REPLACE FUNCTION public.shadow_referral_recovery_summary_v1(p_user uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('outstanding_diamonds',coalesce(sum(owed_diamonds-recovered_diamonds),0),
 'recovered_diamonds',coalesce(sum(recovered_diamonds),0),
 'open_recoveries',count(*) FILTER (WHERE recovered_diamonds<owed_diamonds),
 'outgoing_blocked',coalesce(bool_or(recovered_diamonds<owed_diamonds),false))
 FROM public.shadow_referral_recovery_v1 WHERE user_id=p_user;
$$;
REVOKE ALL ON FUNCTION public.shadow_referral_collect_recovery_v1(uuid),public.shadow_referral_reverse_with_recovery_v1(text,text,numeric),
 public.shadow_referral_recovery_ledger_guard_v1(),public.shadow_referral_recovery_credit_trigger_v1(),public.shadow_referral_recovery_payment_guard_v1(),
 public.shadow_referral_recovery_summary_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
