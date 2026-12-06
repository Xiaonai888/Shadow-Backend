-- STAGING ONLY. Candidate policy v2. Do not install in production.
-- Explicit operator gate; a dependency on the old generated column aborts the
-- whole transaction. Never CASCADE. No history reallocation or policy enable.
-- Safe when pasted into production: the entire installation is skipped unless the
-- existing explicit staging gate is present. Do NOT set it on production.
BEGIN;
DO $seller_install$
BEGIN
 IF current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on' THEN
  RAISE NOTICE 'SKIPPED_STAGING_ONLY: no schema or writer changes applied';
  RETURN;
 END IF;
 IF EXISTS (SELECT 1 FROM public.shadow_seller_policy_v1 WHERE enabled) THEN
  RAISE EXCEPTION 'SELLER_POLICY_MUST_BE_DISABLED';
 END IF;
-- Exact native-unit quote; original/paid values are canonical server records.
-- Candidate interpretation: paid must exceed 50% of original, base Stage and
-- effective share both >=50%; effective 50% is platform-funded; >50% author.
-- The share is independent of PDF's existing author/platform fee split.
CREATE OR REPLACE FUNCTION public.shadow_seller_funding_quote_v2(
 p_kind text,p_original numeric,p_paid numeric,p_author numeric,p_platform numeric,
 p_stage numeric,p_share numeric)
RETURNS TABLE(funding_source text,commission numeric,author_net numeric,platform_net numeric,reason text)
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v numeric; f text;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('episode','pdf') OR p_original IS NULL OR p_paid IS NULL OR p_author IS NULL OR p_platform IS NULL
 OR p_original::text IN ('NaN','Infinity','-Infinity') OR p_paid::text IN ('NaN','Infinity','-Infinity') OR p_author::text IN ('NaN','Infinity','-Infinity') OR p_platform::text IN ('NaN','Infinity','-Infinity')
 OR p_original<=0 OR p_original>=100000000000000000000::numeric OR p_paid<0 OR p_paid>p_original OR p_author<0 OR p_platform<0 OR p_author+p_platform>p_paid
 OR p_original<>round(p_original,4) OR p_paid<>round(p_paid,4) OR p_author<>round(p_author,8) OR p_platform<>round(p_platform,8)
 OR (p_kind='pdf' AND (p_original<>round(p_original,2) OR p_paid<>round(p_paid,2))) THEN
  RAISE EXCEPTION 'SELLER_FUNDING_INVALID_AMOUNT';
 END IF;
 IF p_stage IS NULL OR p_share IS NULL OR p_stage::text IN ('NaN','Infinity','-Infinity') OR p_share::text IN ('NaN','Infinity','-Infinity') OR p_stage NOT BETWEEN 0 AND 100 OR p_share NOT BETWEEN 0 AND 100 OR p_share<p_stage THEN
  RETURN QUERY SELECT 'none'::text,0::numeric,p_author,p_platform,'stage_or_share_unverified'::text; RETURN;
 END IF;
 IF p_paid*2<=p_original THEN
  RETURN QUERY SELECT 'none'::text,0::numeric,p_author,p_platform,'discount_excluded'::text; RETURN;
 END IF;
 IF p_stage<50 OR p_share<50 THEN
  RETURN QUERY SELECT 'none'::text,0::numeric,p_author,p_platform,'stage_below_50'::text; RETURN;
 END IF;
 v:=p_paid*0.10;
 f:=CASE WHEN p_share=50 THEN 'platform' ELSE 'author' END;
 IF (f='platform' AND p_platform<v) OR (f='author' AND p_author<v) THEN
  RETURN QUERY SELECT 'none'::text,0::numeric,p_author,p_platform,'funding_insufficient'::text; RETURN;
 END IF;
 RETURN QUERY SELECT f,v,p_author-CASE WHEN f='author' THEN v ELSE 0 END,p_platform-CASE WHEN f='platform' THEN v ELSE 0 END,'eligible'::text;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_funding_quote_v2(text,numeric,numeric,numeric,numeric,numeric,numeric) FROM PUBLIC,anon,authenticated,service_role;
-- Fail installation if the pure policy does not satisfy the agreed examples.
DECLARE r record; t record; BEGIN
 FOR t IN SELECT * FROM (VALUES
  ('episode',100::numeric,80::numeric,40::numeric,40::numeric,50::numeric,50::numeric,'platform',8::numeric,40::numeric,32::numeric),
  ('episode',100,80,56,24,50,70,'author',8,48,24),
  ('episode',100,80,80,0,50,100,'author',8,72,0),
  ('episode',100,80,32,48,40,40,'none',0,32,48),
  ('episode',100,80,80,0,40,100,'none',0,80,0),
  ('episode',100,50,25,25,50,50,'none',0,25,25),
  ('episode',100,40,20,20,50,50,'none',0,20,20),
  ('episode',100,80,30,30,50,50,'platform',8,30,22),
  ('pdf',10,8,7.20,0.80,50,50,'platform',0.80,7.20,0),
  ('pdf',10,8,8,0,50,50,'none',0,8,0),
  ('pdf',3.99,3.99,3.59,0.40,50,70,'author',0.399,3.191,0.40)
 ) v(kind,original,paid,author,platform,stage,share,source,commission,author_net,platform_net)
 LOOP
  SELECT * INTO STRICT r FROM public.shadow_seller_funding_quote_v2(t.kind,t.original,t.paid,t.author,t.platform,t.stage,t.share);
  IF r.funding_source IS DISTINCT FROM t.source OR r.commission IS DISTINCT FROM t.commission OR r.author_net IS DISTINCT FROM t.author_net OR r.platform_net IS DISTINCT FROM t.platform_net THEN RAISE EXCEPTION 'SELLER_FUNDING_POLICY_TEST_FAILED'; END IF;
 END LOOP;
END;
-- Existing journal previously ALWAYS assumed an author debit. Keep legacy
-- rows unchanged and record the source for new allocations. The generated net
-- author value must reflect funding source, otherwise reports misstate income.
-- Apply once; if a dependent view/function blocks DROP COLUMN, stop/review.
ALTER TABLE public.shadow_seller_commissions_v1
 ADD COLUMN funding_source text NOT NULL DEFAULT 'author',
 ADD COLUMN original_platform_amount numeric(24,8),
 ADD COLUMN stage_share_percent_at_sale numeric,
 ADD COLUMN author_share_percent_at_sale numeric;
ALTER TABLE public.shadow_seller_commissions_v1 DROP COLUMN net_author_amount RESTRICT;
ALTER TABLE public.shadow_seller_commissions_v1
 ADD COLUMN net_author_amount numeric(24,8) GENERATED ALWAYS AS (original_author_amount-CASE WHEN funding_source='author' THEN paid_amount*0.10 ELSE 0 END) STORED,
 ADD COLUMN net_platform_amount numeric(24,8) GENERATED ALWAYS AS (original_platform_amount-CASE WHEN funding_source='platform' THEN paid_amount*0.10 ELSE 0 END) STORED,
 ADD CONSTRAINT shadow_seller_funding_source_v2 CHECK (
  (funding_source='author' AND original_platform_amount IS NULL AND stage_share_percent_at_sale IS NULL AND author_share_percent_at_sale IS NULL)
  OR (funding_source IN ('author','platform') AND original_platform_amount IS NOT NULL AND stage_share_percent_at_sale IS NOT NULL AND author_share_percent_at_sale IS NOT NULL
   AND stage_share_percent_at_sale BETWEEN 50 AND 100 AND author_share_percent_at_sale BETWEEN stage_share_percent_at_sale AND 100
   AND original_platform_amount>=0 AND original_author_amount+original_platform_amount<=paid_amount
   AND paid_amount*2>original_amount
   AND ((funding_source='platform' AND author_share_percent_at_sale=50 AND original_platform_amount>=paid_amount*0.10)
    OR (funding_source='author' AND author_share_percent_at_sale>50)))
 );
END;
$seller_install$;
COMMIT;

SELECT 'SQL 67' AS item,
 CASE WHEN current_setting('shadow.seller_funding_staging',true) IS DISTINCT FROM 'on'
 THEN 'SKIPPED_STAGING_ONLY'
 WHEN to_regprocedure('public.shadow_seller_funding_quote_v2(text,numeric,numeric,numeric,numeric,numeric,numeric)') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.shadow_seller_commissions_v1') AND attname='net_platform_amount' AND attnum>0 AND NOT attisdropped)
 THEN 'INSTALLED_STAGING' ELSE 'REVIEW' END AS status;
