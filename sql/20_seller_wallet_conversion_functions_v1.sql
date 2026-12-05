-- Exact fixed-point conversion; not a source of official exchange rates.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_wallet_quote_v1(p_currency text,p_native numeric,p_usd_per_diamond numeric)
RETURNS numeric LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v numeric;
BEGIN
 IF p_currency IS NULL OR p_currency NOT IN ('DIAMOND','USD') OR p_native IS NULL OR p_native::text IN ('NaN','Infinity','-Infinity') OR p_native<=0 OR p_native<>round(p_native,8) THEN RAISE EXCEPTION 'SELLER_WALLET_QUOTE_INVALID'; END IF;
 IF p_currency='DIAMOND' THEN
  IF p_usd_per_diamond IS NOT NULL THEN RAISE EXCEPTION 'SELLER_WALLET_RATE_UNEXPECTED'; END IF;
  v:=p_native;
 ELSE
  IF p_usd_per_diamond IS NULL OR p_usd_per_diamond::text IN ('NaN','Infinity','-Infinity') OR p_usd_per_diamond<=0 OR p_usd_per_diamond>=1000000000000::numeric OR p_usd_per_diamond<>round(p_usd_per_diamond,12) THEN RAISE EXCEPTION 'SELLER_WALLET_RATE_REQUIRED'; END IF;
  v:=round(p_native/p_usd_per_diamond,8);
 END IF;
 IF v<=0 OR v>=10000000000000000::numeric THEN RAISE EXCEPTION 'SELLER_WALLET_AMOUNT_OUT_OF_RANGE'; END IF;
 RETURN v;
END; $$;
-- Cumulative proportional reversal prevents rounding drift across partial refunds.
CREATE OR REPLACE FUNCTION public.shadow_seller_wallet_reversal_delta_v1(p_credit numeric,p_original_paid numeric,p_previous_paid numeric,p_new_paid numeric,p_previous_diamonds numeric)
RETURNS numeric LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE target numeric;
BEGIN
 IF p_credit IS NULL OR p_original_paid IS NULL OR p_previous_paid IS NULL OR p_new_paid IS NULL OR p_previous_diamonds IS NULL OR
 p_credit::text IN ('NaN','Infinity','-Infinity') OR p_original_paid::text IN ('NaN','Infinity','-Infinity') OR p_previous_paid::text IN ('NaN','Infinity','-Infinity') OR p_new_paid::text IN ('NaN','Infinity','-Infinity') OR p_previous_diamonds::text IN ('NaN','Infinity','-Infinity') OR
 p_credit<=0 OR p_original_paid<=0 OR p_previous_paid<0 OR p_new_paid<=0 OR p_previous_paid+p_new_paid>p_original_paid OR p_previous_diamonds<0 OR p_previous_diamonds>p_credit OR p_credit<>round(p_credit,8) OR p_previous_diamonds<>round(p_previous_diamonds,8) OR p_original_paid<>round(p_original_paid,4) OR p_previous_paid<>round(p_previous_paid,4) OR p_new_paid<>round(p_new_paid,4) THEN RAISE EXCEPTION 'SELLER_REFUND_AMOUNT_INVALID'; END IF;
 IF p_previous_diamonds<>round(p_credit*p_previous_paid/p_original_paid,8) THEN RAISE EXCEPTION 'SELLER_REFUND_LEDGER_MISMATCH'; END IF;
 target:=round(p_credit*(p_previous_paid+p_new_paid)/p_original_paid,8);
 RETURN target-p_previous_diamonds;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_wallet_quote_v1(text,numeric,numeric),public.shadow_seller_wallet_reversal_delta_v1(numeric,numeric,numeric,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
