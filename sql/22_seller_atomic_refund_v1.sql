-- Internal seller refund primitive. Canonical refund must be verified/deduped and
-- author/platform reversal must be committed in same transaction. Do not expose.
-- Insufficient unreserved balance stops this primitive; production debt/recovery
-- workflow remains mandatory. Never debit reserved funds or silently lose refund.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_reverse_settlement_v1(p_kind text,p_source_key text,p_refund_key text,p_refunded_paid numeric)
RETURNS TABLE(native_reversal numeric,wallet_diamonds numeric,new_reversal boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE c public.shadow_seller_commissions_v1%ROWTYPE; w public.shadow_seller_wallet_credits_v1%ROWTYPE; r public.shadow_seller_commission_reversals_v1%ROWTYPE; m public.shadow_seller_wallet_reversals_v1%ROWTYPE; v_prior_paid numeric; v_prior_diamonds numeric; v_delta numeric; v_key text;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('episode','pdf') OR p_source_key IS NULL OR char_length(p_source_key) NOT BETWEEN 1 AND 250 OR p_source_key<>btrim(p_source_key) OR p_refund_key IS NULL OR char_length(p_refund_key) NOT BETWEEN 1 AND 250 OR p_refund_key<>btrim(p_refund_key) OR p_refunded_paid IS NULL OR p_refunded_paid::text IN ('NaN','Infinity','-Infinity') OR p_refunded_paid<=0 OR p_refunded_paid<>round(p_refunded_paid,4) OR (p_kind='pdf' AND p_refunded_paid<>round(p_refunded_paid,2)) THEN RAISE EXCEPTION 'SELLER_REFUND_INVALID'; END IF;
 IF p_kind='episode' THEN PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_unlock:'||p_source_key,0));
 ELSE PERFORM pg_advisory_xact_lock(hashtextextended('shadow_seller_pdf:'||p_source_key,0)); END IF;
 SELECT * INTO c FROM public.shadow_seller_commissions_v1 x WHERE x.sale_kind=p_kind AND x.source_key=p_source_key FOR UPDATE;
 IF NOT FOUND THEN
  IF EXISTS(SELECT 1 FROM public.shadow_seller_commission_reversals_v1 x WHERE x.refund_source_key=p_refund_key) THEN RAISE EXCEPTION 'SELLER_REFUND_REPLAY_MISMATCH'; END IF;
  -- Canonical caller must separately route referral-only refunds to legacy routine.
  RETURN QUERY SELECT 0::numeric,0::numeric,false; RETURN;
 END IF;
 SELECT * INTO STRICT w FROM public.shadow_seller_wallet_credits_v1 x WHERE x.commission_id=c.id;
 IF w.seller_user_id<>c.seller_user_id OR w.currency<>c.currency OR NOT EXISTS(SELECT 1 FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=w.seller_user_id AND l.event_kind='commission' AND l.source_key=w.ledger_source_key AND l.balance_delta=w.credited_diamonds AND l.reserved_delta=0) THEN RAISE EXCEPTION 'SELLER_WALLET_CREDIT_MISMATCH'; END IF;
 SELECT * INTO r FROM public.shadow_seller_commission_reversals_v1 x WHERE x.refund_source_key=p_refund_key;
 IF FOUND THEN
  IF r.commission_id<>c.id OR r.refunded_paid_amount<>p_refunded_paid THEN RAISE EXCEPTION 'SELLER_REFUND_REPLAY_MISMATCH'; END IF;
  SELECT * INTO STRICT m FROM public.shadow_seller_wallet_reversals_v1 x WHERE x.reversal_id=r.id AND x.commission_id=c.id;
  IF m.reversed_diamonds>0 AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=c.seller_user_id AND l.event_kind='commission_reversal' AND l.source_key=m.ledger_source_key AND l.balance_delta=-m.reversed_diamonds AND l.reserved_delta=0) THEN RAISE EXCEPTION 'SELLER_REFUND_LEDGER_MISMATCH'; END IF;
  RETURN QUERY SELECT r.reversed_commission_amount,m.reversed_diamonds,false; RETURN;
 END IF;
 IF EXISTS(SELECT 1 FROM public.shadow_seller_commission_reversals_v1 x LEFT JOIN public.shadow_seller_wallet_reversals_v1 y ON y.reversal_id=x.id AND y.commission_id=x.commission_id WHERE x.commission_id=c.id AND y.reversal_id IS NULL) THEN RAISE EXCEPTION 'SELLER_REFUND_LEDGER_MISSING'; END IF;
 SELECT coalesce(sum(x.refunded_paid_amount),0),coalesce(sum(y.reversed_diamonds),0) INTO v_prior_paid,v_prior_diamonds FROM public.shadow_seller_commission_reversals_v1 x JOIN public.shadow_seller_wallet_reversals_v1 y ON y.reversal_id=x.id AND y.commission_id=x.commission_id WHERE x.commission_id=c.id;
 v_delta:=public.shadow_seller_wallet_reversal_delta_v1(w.credited_diamonds,c.paid_amount,v_prior_paid,p_refunded_paid,v_prior_diamonds);
 IF v_delta>0 THEN
  PERFORM 1 FROM public.shadow_referral_wallets_v1 x WHERE x.user_id=c.seller_user_id AND x.balance_diamonds-x.reserved_diamonds>=v_delta FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_REFUND_RECOVERY_REQUIRED'; END IF;
 END IF;
 INSERT INTO public.shadow_seller_commission_reversals_v1(commission_id,refund_source_key,refunded_paid_amount) VALUES(c.id,p_refund_key,p_refunded_paid) RETURNING * INTO r;
 v_key:='seller:reversal:'||r.id::text;
 IF v_delta>0 THEN PERFORM public.shadow_referral_apply_ledger_v1(c.seller_user_id,'commission_reversal',v_key,-v_delta,0); END IF;
 INSERT INTO public.shadow_seller_wallet_reversals_v1(reversal_id,commission_id,ledger_source_key,reversed_diamonds) VALUES(r.id,c.id,v_key,v_delta);
 RETURN QUERY SELECT r.reversed_commission_amount,v_delta,true;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_reverse_settlement_v1(text,text,text,numeric) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.shadow_seller_reverse_settlement_v1(text,text,text,numeric) IS 'Internal seller-only refund, original conversion snapshot, cumulative rounding, idempotent. Canonical caller must route referral-only refunds and reconcile author and actual refund atomically. Recovery required if insufficient available balance.';
COMMIT;
