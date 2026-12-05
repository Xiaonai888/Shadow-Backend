-- Replacement RPC candidate for the existing release_aba_payment call ONLY.
-- The existing server must first verify the actual ABA transaction, amount,
-- recipient, package and order. Do not call this from HTTP body or client.
-- Telegram, Binance, manual credits and premium are not covered by this RPC.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_release_aba_verified_v1(
 p_order_id text,p_aba_transaction_id text,p_aba_payload jsonb)
RETURNS public.user_wallets LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p public.payment_transactions%ROWTYPE; w public.user_wallets%ROWTYPE;
 v_before numeric; v_after numeric; v_reference text:=btrim(coalesce(p_aba_transaction_id,''));
BEGIN
 PERFORM public.shadow_referral_require_funding_tracking_v1();
 IF length(v_reference) NOT BETWEEN 1 AND 200 OR nullif(btrim(p_order_id),'') IS NULL THEN RAISE EXCEPTION 'REFERRAL_ABA_REFERENCE_REQUIRED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('shadow_referral_aba:'||v_reference,0));
 SELECT * INTO STRICT p FROM public.payment_transactions WHERE order_id=p_order_id FOR UPDATE;
 -- Old successful payments are never credited into provenance on replay.
 IF p.status='success' THEN
  SELECT * INTO STRICT w FROM public.user_wallets WHERE user_id=p.user_id;
  RETURN w;
 END IF;
 IF p.status IS DISTINCT FROM 'waiting_payment' OR p.purchase_type IS DISTINCT FROM 'diamonds'
 OR p.payment_method IS DISTINCT FROM 'aba_khqr' OR p.diamonds<=0 OR p.amount_usd<=0
 OR coalesce(p.premium_bonus_diamonds,0)<>0 OR coalesce(p.premium_base_diamonds,0)<>0 THEN
  RAISE EXCEPTION 'REFERRAL_ABA_SOURCE_NOT_SUPPORTED';
 END IF;
 IF EXISTS(SELECT 1 FROM public.payment_transactions q WHERE q.id<>p.id AND q.status='success' AND (q.aba_transaction_id=v_reference OR q.aba_trx_id=v_reference))
 OR EXISTS(SELECT 1 FROM public.shadow_referral_paid_credit_evidence_v1 q WHERE q.provider_reference=v_reference OR q.payment_id=p.id) THEN
  RAISE EXCEPTION 'REFERRAL_ABA_REFERENCE_ALREADY_USED';
 END IF;
 INSERT INTO public.user_wallets(user_id,diamond_balance,gem_balance) VALUES(p.user_id,0,0) ON CONFLICT(user_id) DO NOTHING;
 SELECT diamond_balance INTO STRICT v_before FROM public.user_wallets WHERE user_id=p.user_id FOR UPDATE;
 w:=public.release_aba_payment(p_order_id,v_reference,p_aba_payload);
 SELECT diamond_balance INTO STRICT v_after FROM public.user_wallets WHERE user_id=p.user_id;
 IF w.user_id IS DISTINCT FROM p.user_id OR v_after IS DISTINCT FROM v_before+p.diamonds
 OR NOT EXISTS(SELECT 1 FROM public.payment_transactions q WHERE q.id=p.id AND q.status='success' AND q.aba_transaction_id=v_reference AND q.paid_at IS NOT NULL) THEN
  RAISE EXCEPTION 'REFERRAL_ABA_CREDIT_MISMATCH';
 END IF;
 INSERT INTO public.shadow_referral_paid_credit_evidence_v1(payment_id,user_id,provider_reference,diamonds) VALUES(p.id,p.user_id,v_reference,p.diamonds);
 INSERT INTO public.shadow_referral_paid_funding_v1 AS f(user_id,verified_remaining) VALUES(p.user_id,p.diamonds)
 ON CONFLICT(user_id) DO UPDATE SET verified_remaining=least(v_after,f.verified_remaining+excluded.verified_remaining),updated_at=clock_timestamp();
 RETURN w;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_release_aba_verified_v1(text,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_release_aba_verified_v1(text,text,jsonb) TO service_role;
COMMIT;
