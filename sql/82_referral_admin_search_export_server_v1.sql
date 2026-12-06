-- Add only two narrow, read-only service-role RPCs. Existing reporting stays intact.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_admin_username_server_v1(p_username text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_ids uuid[];
BEGIN
 IF p_username IS NULL OR length(p_username) NOT BETWEEN 1 AND 99 OR p_username ~ '[[:space:][:cntrl:]]' THEN
   RAISE EXCEPTION 'REFERRAL_ADMIN_SEARCH_INVALID';
 END IF;
 SELECT array_agg(u.id) INTO v_ids FROM (
  SELECT id FROM public.users WHERE lower(username)=lower(p_username) LIMIT 2
 ) u;
 IF cardinality(v_ids)>1 THEN RAISE EXCEPTION 'REFERRAL_ADMIN_SEARCH_AMBIGUOUS'; END IF;
 RETURN v_ids[1];
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_admin_username_server_v1(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_admin_username_server_v1(text) TO service_role;

CREATE OR REPLACE FUNCTION public.shadow_referral_admin_export_server_v1(p_month text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_month date; v_start timestamptz; v_end timestamptz; v_result jsonb;
BEGIN
 IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR left(p_month,4)='0000' THEN
  RAISE EXCEPTION 'REFERRAL_ADMIN_MONTH_INVALID'; END IF;
 v_month:=make_date(left(p_month,4)::integer,right(p_month,2)::integer,1);
 IF v_month>date_trunc('month',statement_timestamp() AT TIME ZONE 'Asia/Phnom_Penh')::date THEN
  RAISE EXCEPTION 'REFERRAL_ADMIN_MONTH_INVALID'; END IF;
 v_start:=v_month::timestamp AT TIME ZONE 'Asia/Phnom_Penh';
 v_end:=(v_month+interval '1 month') AT TIME ZONE 'Asia/Phnom_Penh';
 -- Refuse oversized months, never silently export a partial financial report.
 WITH candidates AS MATERIALIZED (
  SELECT c.id,c.author_id,c.reader_id,c.unlocked_at,c.actual_paid_diamonds,c.commission_diamonds
  FROM public.shadow_referral_commissions_v1 c
  WHERE c.unlocked_at>=v_start AND c.unlocked_at<v_end
  ORDER BY c.unlocked_at DESC,c.id DESC LIMIT 10001
 ), count_rows AS (SELECT count(*) AS n FROM candidates), cohort AS (
  SELECT c.*,coalesce((SELECT sum(r.reversed_diamonds) FROM public.shadow_referral_commission_reversals_v1 r WHERE r.commission_id=c.id),0) AS reversed_diamonds
  FROM candidates c CROSS JOIN count_rows k WHERE k.n<=10000
 )
 SELECT CASE WHEN k.n>10000 THEN NULL ELSE coalesce((SELECT jsonb_agg(jsonb_build_object(
   'id',c.id,'author_id',c.author_id,'reader_id',c.reader_id,'unlocked_at',c.unlocked_at,
   'actual_paid_diamonds',c.actual_paid_diamonds::text,'commission_diamonds',c.commission_diamonds::text,
   'reversed_diamonds',c.reversed_diamonds::text,'net_commission_diamonds',(c.commission_diamonds-c.reversed_diamonds)::text)
   ORDER BY c.unlocked_at DESC,c.id DESC) FROM cohort c),'[]'::jsonb) END INTO v_result FROM count_rows k;
 IF v_result IS NULL THEN RAISE EXCEPTION 'REFERRAL_EXPORT_LIMIT_EXCEEDED'; END IF;
 RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_admin_export_server_v1(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_admin_export_server_v1(text) TO service_role;
COMMIT;
