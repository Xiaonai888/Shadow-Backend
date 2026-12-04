-- INTERNAL refund reversal. Works even while feature is disabled or link expired.
-- Caller must authenticate canonical refund, supply verified refunded paid amount,
-- and reconcile author/platform/referral allocations within the same transaction.
-- If available balance is insufficient, explicitly stop this internal operation;
-- production refund/debt and reserved-payment reconciliation must be integrated
-- before launch. Never silently drop a reversal or debit reserved funds.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_reverse_commission_v1(
 p_unlock_key text,p_refund_key text,p_refunded_paid_diamonds numeric)
RETURNS numeric LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE c public.shadow_referral_commissions_v1%ROWTYPE;
 r public.shadow_referral_commission_reversals_v1%ROWTYPE;
 v_referrer uuid; v_reversed numeric; v_amount numeric;
BEGIN
 IF p_unlock_key IS NULL OR length(p_unlock_key) NOT BETWEEN 1 AND 250
 OR p_refund_key IS NULL OR length(p_refund_key) NOT BETWEEN 1 AND 250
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
  RETURN r.reversed_diamonds; -- original allocation, NOT a new reversal
 END IF;
 SELECT coalesce(sum(reversed_diamonds),0) INTO v_reversed FROM public.shadow_referral_commission_reversals_v1 WHERE commission_id=c.id;
 IF v_amount+v_reversed>c.commission_diamonds THEN RAISE EXCEPTION 'REFERRAL_REFUND_EXCEEDS_ORIGINAL'; END IF;
 SELECT referrer_id INTO STRICT v_referrer FROM public.shadow_referral_links_v1 WHERE reader_id=c.reader_id;
 PERFORM 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=v_referrer AND balance_diamonds-reserved_diamonds>=v_amount FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_REFUND_RECOVERY_REQUIRED'; END IF;
 INSERT INTO public.shadow_referral_commission_reversals_v1(commission_id,refund_source_key,reversed_diamonds)
 VALUES(c.id,p_refund_key,v_amount);
 PERFORM public.shadow_referral_apply_ledger_v1(v_referrer,'commission_reversal',p_refund_key,-v_amount,0);
 RETURN v_amount;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_reverse_commission_v1(text,text,numeric) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.shadow_referral_reverse_commission_v1(text,text,numeric) IS 'Internal refund primitive; refund replay returns original amount. Insufficient funds require separate recovery/debt workflow, not an unrecorded refund.';
COMMIT;
