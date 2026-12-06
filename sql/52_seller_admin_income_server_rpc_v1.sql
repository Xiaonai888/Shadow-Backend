-- Backend MUST verify admin session and seller.income.read (owner-only initially).
-- One consistent snapshot; exact decimal strings; selected purchase month in
-- Cambodia time, cumulative reversals. No buyer identity, wallet mutation/export.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_admin_income_server_v1(p_store uuid,p_month text,p_page integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; v_start timestamptz; v_end timestamptz; v_date date; a jsonb; sums jsonb; n integer;
BEGIN
 IF p_store IS NULL OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 999999
 OR p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR left(p_month,4)='0000'
 OR p_month>to_char(statement_timestamp() AT TIME ZONE 'Asia/Phnom_Penh','YYYY-MM') THEN RAISE EXCEPTION 'SELLER_ADMIN_INVALID_MONTH'; END IF;
 SELECT owner_user_id INTO v_owner FROM public.shadow_seller_stores_v1 WHERE id=p_store;
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_STORE_NOT_AVAILABLE'; END IF;
 v_date:=(p_month||'-01')::date;
 v_start:=v_date::timestamp AT TIME ZONE 'Asia/Phnom_Penh';
 v_end:=(v_date+interval '1 month') AT TIME ZONE 'Asia/Phnom_Penh';
 -- Do not silently hide an uncredited commission in the report.
 IF EXISTS(SELECT 1 FROM public.shadow_seller_commissions_v1 c
 LEFT JOIN public.shadow_seller_wallet_credits_v1 w ON w.commission_id=c.id AND w.seller_user_id=c.seller_user_id
 WHERE c.seller_user_id=v_owner AND c.purchased_at>=v_start AND c.purchased_at<v_end AND w.commission_id IS NULL)
 THEN RAISE EXCEPTION 'SELLER_ACCOUNTING_REVIEW_REQUIRED'; END IF;
 WITH base AS MATERIALIZED (
  SELECT c.id,c.sale_kind,c.story_id,c.currency,c.paid_amount,c.commission_amount,w.credited_diamonds,
  coalesce(r.native,0) reversed_native,coalesce(r.diamonds,0) reversed_diamonds,c.purchased_at
  FROM public.shadow_seller_commissions_v1 c JOIN public.shadow_seller_wallet_credits_v1 w ON w.commission_id=c.id AND w.seller_user_id=c.seller_user_id
  LEFT JOIN LATERAL (SELECT sum(x.reversed_commission_amount) native,sum(m.reversed_diamonds) diamonds
   FROM public.shadow_seller_commission_reversals_v1 x LEFT JOIN public.shadow_seller_wallet_reversals_v1 m ON m.reversal_id=x.id AND m.commission_id=x.commission_id
   WHERE x.commission_id=c.id) r ON true
  WHERE c.seller_user_id=v_owner AND c.purchased_at>=v_start AND c.purchased_at<v_end
 ), candidates AS MATERIALIZED (SELECT * FROM base ORDER BY purchased_at DESC,id DESC LIMIT 11 OFFSET (p_page-1)*10),
 page AS (SELECT * FROM candidates ORDER BY purchased_at DESC,id DESC LIMIT 10),
 summary AS (SELECT currency,count(*)::text sales_count,sum(commission_amount)::text gross_commission,sum(reversed_native)::text reversed_commission,sum(commission_amount-reversed_native)::text net_commission,sum(credited_diamonds-reversed_diamonds)::text net_wallet_diamonds FROM base GROUP BY currency)
 SELECT (SELECT count(*)::integer FROM candidates),
 (SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'sale_kind',q.sale_kind,'story_id',q.story_id,'currency',q.currency,'paid_amount',q.paid_amount::text,'commission_amount',q.commission_amount::text,'credited_diamonds',q.credited_diamonds::text,'reversed_native',q.reversed_native::text,'reversed_diamonds',q.reversed_diamonds::text,'purchased_at',q.purchased_at) ORDER BY q.purchased_at DESC,q.id DESC),'[]'::jsonb) FROM page q),
 (SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.currency),'[]'::jsonb) FROM summary s)
 INTO n,a,sums;
 RETURN jsonb_build_object('items',a,'page',p_page,'pageSize',10,'mayHaveNext',n>10,'month',p_month,'reportBasis','purchase_month_cumulative_reversals','summary',sums);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_admin_income_server_v1(uuid,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_admin_income_server_v1(uuid,text,integer) TO service_role;
COMMIT;
