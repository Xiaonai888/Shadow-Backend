-- Wrap the existing auto-verified Binance worker, not manual admin topups.
-- It reports only freshly applied credits; do not backfill previously paid orders.
-- The legacy approval RPC must be reviewed on staging before switching workers.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_binance_credit_evidence_v1(
 order_id uuid PRIMARY KEY REFERENCES public.binance_checkout_orders(id),
 user_id uuid NOT NULL,
 provider_reference text NOT NULL UNIQUE CHECK(length(provider_reference) BETWEEN 1 AND 200),
 diamonds numeric(20,6) NOT NULL CHECK(diamonds>0 AND diamonds::text NOT IN ('NaN','Infinity','-Infinity')),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.shadow_referral_binance_credit_evidence_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_referral_binance_credit_evidence_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.shadow_referral_auto_credit_binance_v1(p_limit integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb; item jsonb; o public.binance_checkout_orders%ROWTYPE;
 v_balance numeric; v_ref text; v_amount numeric; v_count integer;
BEGIN
 PERFORM public.shadow_referral_require_funding_tracking_v1();
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'REFERRAL_BINANCE_BATCH_INVALID'; END IF;
 result:=public.auto_credit_binance_checkout_v1(p_limit);
 IF result->>'ok' IS DISTINCT FROM 'true' OR jsonb_typeof(result->'credited_orders') IS DISTINCT FROM 'array'
 OR coalesce(result->>'credited','') !~ '^[0-9]{1,2}$' THEN RAISE EXCEPTION 'REFERRAL_BINANCE_RESULT_INVALID'; END IF;
 v_count:=jsonb_array_length(result->'credited_orders');
 IF v_count<>(result->>'credited')::integer OR v_count>p_limit THEN RAISE EXCEPTION 'REFERRAL_BINANCE_COUNT_MISMATCH'; END IF;
 -- Worker and provenance updates share the same SQL transaction. Any mismatch
 -- rolls back the worker, its wallet credits, and the provenance records.
 FOR item IN SELECT value FROM jsonb_array_elements(result->'credited_orders') LOOP
  SELECT * INTO STRICT o FROM public.binance_checkout_orders WHERE id=(item->>'order_id')::uuid FOR UPDATE;
  v_ref:=upper(btrim(coalesce(o.verified_transaction_id,'')));
  v_amount:=(item->>'diamonds')::numeric;
  IF o.status IS DISTINCT FROM 'credited' OR o.credited_at IS NULL OR o.user_id IS DISTINCT FROM (item->>'user_id')::uuid
   OR o.diamonds IS DISTINCT FROM v_amount OR v_amount IS NULL OR v_amount<=0 OR v_amount::text IN ('NaN','Infinity','-Infinity')
   OR length(v_ref) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'REFERRAL_BINANCE_ORDER_MISMATCH'; END IF;
  SELECT diamond_balance INTO STRICT v_balance FROM public.user_wallets WHERE user_id=o.user_id FOR UPDATE;
  IF v_balance<v_amount THEN RAISE EXCEPTION 'REFERRAL_BINANCE_WALLET_MISMATCH'; END IF;
  INSERT INTO public.shadow_referral_binance_credit_evidence_v1(order_id,user_id,provider_reference,diamonds)
  VALUES(o.id,o.user_id,v_ref,v_amount);
  INSERT INTO public.shadow_referral_paid_funding_v1 AS f(user_id,verified_remaining) VALUES(o.user_id,v_amount)
  ON CONFLICT(user_id) DO UPDATE SET verified_remaining=least(v_balance,f.verified_remaining+excluded.verified_remaining),updated_at=clock_timestamp();
 END LOOP;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_auto_credit_binance_v1(integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_auto_credit_binance_v1(integer) TO service_role;
COMMIT;
