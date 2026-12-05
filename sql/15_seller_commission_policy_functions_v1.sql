-- Batch 04 / 15. Pure policy calculation, no wallet or database writes.
-- Unconfirmed discount policy is fail-closed. Referral threshold is strictly >50% paid.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_commission_amount_v1(
 p_kind text,p_mode text,p_original numeric,p_paid numeric,p_author_amount numeric)
RETURNS numeric LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('episode','pdf') OR p_mode IS NULL OR p_mode NOT IN ('unconfirmed','same_as_referral','all_positive_paid')
 OR p_original IS NULL OR p_paid IS NULL OR p_author_amount IS NULL
 OR p_original::text IN ('NaN','Infinity','-Infinity') OR p_paid::text IN ('NaN','Infinity','-Infinity') OR p_author_amount::text IN ('NaN','Infinity','-Infinity')
 OR p_original<=0 OR p_original>=100000000000000000000::numeric OR p_paid<0 OR p_paid>p_original OR p_author_amount<0 OR p_author_amount>p_paid OR p_author_amount>=10000000000000000::numeric
 OR p_original<>round(p_original,4) OR p_paid<>round(p_paid,4) OR p_author_amount<>round(p_author_amount,8)
 OR (p_kind='pdf' AND (p_original<>round(p_original,2) OR p_paid<>round(p_paid,2))) THEN
  RAISE EXCEPTION 'SELLER_COMMISSION_INVALID_AMOUNT';
 END IF;
 IF p_mode='unconfirmed' OR p_paid=0 OR (p_mode='same_as_referral' AND p_paid*2<=p_original) THEN RETURN 0; END IF;
 IF p_author_amount<p_paid*0.10 THEN RETURN 0; END IF;
 RETURN p_paid*0.10;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_commission_amount_v1(text,text,numeric,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.shadow_seller_commission_amount_v1(text,text,numeric,numeric,numeric) IS 'Pure 10 percent native-unit quote. Not permission to debit or credit. Caller must verify funding and canonical sale; author amount insufficient returns zero.';
COMMIT;
