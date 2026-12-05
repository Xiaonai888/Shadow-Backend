-- Month cohort report in Cambodia time. Reversals of selected month's unlocks
-- are cumulative as of report time, including later refunds. NOT cash-flow by refund month.
-- No payout or author balance mutation. Excel adapter must use same cohort semantics.
BEGIN;
CREATE INDEX IF NOT EXISTS shadow_referral_commission_admin_month_v1
 ON public.shadow_referral_commissions_v1(unlocked_at DESC,id DESC);
CREATE OR REPLACE FUNCTION public.shadow_referral_admin_income_v1(p_month text,p_page integer DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_offset bigint; v_start timestamptz; v_end timestamptz; v_month date; v_result jsonb;
BEGIN
 v_offset:=public.shadow_referral_page_offset_v1(p_page);
 IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR left(p_month,4)='0000' THEN
  RAISE EXCEPTION 'REFERRAL_ADMIN_MONTH_INVALID'; END IF;
 v_month:=make_date(left(p_month,4)::integer,right(p_month,2)::integer,1);
 IF v_month>date_trunc('month',statement_timestamp() AT TIME ZONE 'Asia/Phnom_Penh')::date THEN
  RAISE EXCEPTION 'REFERRAL_ADMIN_MONTH_INVALID'; END IF;
 v_start:=v_month::timestamp AT TIME ZONE 'Asia/Phnom_Penh';
 v_end:=(v_month+interval '1 month') AT TIME ZONE 'Asia/Phnom_Penh';
 WITH cohort AS MATERIALIZED (
  SELECT c.id,c.author_id,c.reader_id,c.unlocked_at,c.actual_paid_diamonds,c.commission_diamonds,
   coalesce((SELECT sum(r.reversed_diamonds) FROM public.shadow_referral_commission_reversals_v1 r WHERE r.commission_id=c.id),0) AS reversed_diamonds
  FROM public.shadow_referral_commissions_v1 c WHERE c.unlocked_at>=v_start AND c.unlocked_at<v_end
 ), totals AS (
  SELECT coalesce(sum(commission_diamonds),0) gross,coalesce(sum(reversed_diamonds),0) reversed,count(*) total FROM cohort
 ), candidates AS MATERIALIZED (
  SELECT * FROM cohort ORDER BY unlocked_at DESC,id DESC LIMIT 11 OFFSET v_offset
 ), page_rows AS (
  SELECT id,author_id,reader_id,unlocked_at,actual_paid_diamonds::text AS actual_paid_diamonds,
   commission_diamonds::text AS commission_diamonds,reversed_diamonds::text AS reversed_diamonds,
   (commission_diamonds-reversed_diamonds)::text AS net_commission_diamonds
  FROM candidates ORDER BY unlocked_at DESC,id DESC LIMIT 10
 )
 SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.unlocked_at DESC,p.id DESC) FROM page_rows p),'[]'::jsonb),
  'page',p_page,'pageSize',10,'mayHaveNext',(SELECT count(*)>10 FROM candidates),
  'summary',jsonb_build_object('gross_commission_diamonds',t.gross::text,'reversed_diamonds',t.reversed::text,'net_commission_diamonds',(t.gross-t.reversed)::text,'total_events',t.total),
  'month',p_month,'timezone','Asia/Phnom_Penh','reportBasis','unlock_month_cumulative_reversals') INTO v_result FROM totals t;
 RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_admin_income_v1(text,integer) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
