-- Replaces only the Batch 21 referral wrapper, not the legacy payment RPC.
-- Automatic, unique, server-matched ABA payment-link orders only. Manual approvals
-- and Premium stay on existing RPCs. No trigger or policy is enabled here.
BEGIN;
DO $$ BEGIN
 IF has_schema_privilege('anon','public','CREATE') OR has_schema_privilege('authenticated','public','CREATE') OR has_schema_privilege('service_role','public','CREATE') THEN
  RAISE EXCEPTION 'REFERRAL_UNSAFE_PUBLIC_SCHEMA_CREATE';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.shadow_referral_release_telegram_verified_v1(
 p_payment_id uuid,p_telegram_payment_id uuid,p_trx_id text,p_apv text,p_payer_name text)
RETURNS public.payment_transactions LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.payment_transactions%ROWTYPE; r public.payment_transactions%ROWTYPE;
 v_before numeric; v_after numeric; v_ref text:=btrim(coalesce(p_trx_id,''));
BEGIN
 PERFORM public.shadow_referral_require_funding_tracking_v1();
 IF p_payment_id IS NULL OR p_telegram_payment_id IS NULL OR length(v_ref) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'REFERRAL_TELEGRAM_REFERENCE_REQUIRED'; END IF;
 -- Match Batch 20 ABA wrapper lock. Legacy direct callers must be cut over
 -- together; their independent locks are not a proof of cross-path uniqueness.
 PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_aba:'||v_ref,0));
 SELECT * INTO STRICT p FROM public.payment_transactions WHERE id=p_payment_id FOR UPDATE;
 IF p.status='success' THEN RETURN p; END IF; -- no historical evidence on retries
 IF p.status IS DISTINCT FROM 'waiting_payment' OR p.purchase_type IS DISTINCT FROM 'diamonds'
 OR p.payment_method IS DISTINCT FROM 'aba_payment_link' OR p.currency IS DISTINCT FROM 'USD' OR p.diamonds<=0 OR p.amount_usd<=0
 OR coalesce(p.premium_base_diamonds,0)<>0 OR coalesce(p.premium_bonus_diamonds,0)<>0 THEN
  RAISE EXCEPTION 'REFERRAL_TELEGRAM_SOURCE_NOT_SUPPORTED'; END IF;
 IF EXISTS(SELECT 1 FROM public.payment_transactions q WHERE q.id<>p.id AND q.status='success'
  AND (q.aba_transaction_id=v_ref OR q.aba_trx_id=v_ref OR q.telegram_payment_id=p_telegram_payment_id))
 OR EXISTS(SELECT 1 FROM public.shadow_referral_paid_credit_evidence_v1 q WHERE q.payment_id=p.id OR q.provider_reference=v_ref) THEN
  RAISE EXCEPTION 'REFERRAL_ABA_REFERENCE_ALREADY_USED'; END IF;
 -- Serialize matching/reuse of the actual Telegram receipt row as well.
 PERFORM 1 FROM public.telegram_payments WHERE id=p_telegram_payment_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_TELEGRAM_RECEIPT_NOT_FOUND'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.telegram_payments t WHERE t.id=p_telegram_payment_id
  AND t.trx_id=v_ref AND t.amount_usd=p.amount_usd AND t.currency='USD'
  AND t.status='received' AND t.match_status='unmatched'
  AND t.matched_payment_id IS NULL AND t.matched_user_id IS NULL) THEN
  RAISE EXCEPTION 'REFERRAL_TELEGRAM_RECEIPT_MISMATCH'; END IF;
 IF EXISTS(SELECT 1 FROM public.telegram_payments WHERE id=p_telegram_payment_id
  AND (matched_payment_id IS NOT NULL AND matched_payment_id<>p.id OR matched_user_id IS NOT NULL AND matched_user_id<>p.user_id)) THEN
  RAISE EXCEPTION 'REFERRAL_TELEGRAM_RECEIPT_ALREADY_MATCHED'; END IF;
 INSERT INTO public.user_wallets(user_id,diamond_balance,gem_balance) VALUES(p.user_id,0,0) ON CONFLICT(user_id) DO NOTHING;
 SELECT diamond_balance INTO STRICT v_before FROM public.user_wallets WHERE user_id=p.user_id FOR UPDATE;
 r:=public.release_payment_from_telegram(p.id,p_telegram_payment_id,v_ref,p_apv,p_payer_name);
 SELECT diamond_balance INTO STRICT v_after FROM public.user_wallets WHERE user_id=p.user_id;
 IF r.id IS DISTINCT FROM p.id OR r.user_id IS DISTINCT FROM p.user_id OR r.status IS DISTINCT FROM 'success'
 OR r.telegram_payment_id IS DISTINCT FROM p_telegram_payment_id OR r.aba_trx_id IS DISTINCT FROM v_ref OR r.paid_at IS NULL
 OR v_after IS DISTINCT FROM v_before+p.diamonds OR NOT EXISTS(SELECT 1 FROM public.telegram_payments
  WHERE id=p_telegram_payment_id AND matched_payment_id=p.id AND matched_user_id=p.user_id AND status='auto_released') THEN
  RAISE EXCEPTION 'REFERRAL_TELEGRAM_CREDIT_MISMATCH'; END IF;
 INSERT INTO public.shadow_referral_paid_credit_evidence_v1(payment_id,user_id,provider_reference,diamonds)
 VALUES(p.id,p.user_id,v_ref,p.diamonds);
 INSERT INTO public.shadow_referral_paid_funding_v1 AS f(user_id,verified_remaining) VALUES(p.user_id,p.diamonds)
 ON CONFLICT(user_id) DO UPDATE SET verified_remaining=least(v_after,f.verified_remaining+excluded.verified_remaining),updated_at=clock_timestamp();
 RETURN r;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_release_telegram_verified_v1(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_release_telegram_verified_v1(uuid,uuid,text,text,text) TO service_role;
COMMIT;
