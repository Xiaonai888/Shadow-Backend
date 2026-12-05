-- New version only. Keep legacy production function unchanged until integration.
-- Allocation report uses original sale commission for non-void earnings; refund cohort is separately reported.
BEGIN;
CREATE OR REPLACE FUNCTION public.get_admin_episode_income_summary_referral_v2(p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF p_from IS NOT NULL AND p_to IS NOT NULL AND p_from >= p_to THEN
    RAISE EXCEPTION 'Invalid date range' USING ERRCODE = '22023';
  END IF;

  WITH earnings AS (
    SELECT
      count(*)::bigint AS earning_row_count,
      coalesce(sum(
        coalesce(e.paid_diamonds, 0)::numeric *
        coalesce(nullif(e.diamond_to_usd_rate, 0)::numeric, 0.01)
      ), 0) AS gross_sales_usd,
      coalesce(sum(
        coalesce(e.net_paid_diamonds, 0)::numeric *
        coalesce(nullif(e.diamond_to_usd_rate, 0)::numeric, 0.01)
      ), 0) AS distributable_revenue_usd,
      coalesce(sum(
        coalesce(e.author_earned_diamonds, 0)::numeric *
        coalesce(nullif(e.diamond_to_usd_rate, 0)::numeric, 0.01)
      ), 0) AS author_earnings_usd,
      coalesce(sum(
        coalesce(e.platform_earned_diamonds, 0)::numeric *
        coalesce(nullif(e.diamond_to_usd_rate, 0)::numeric, 0.01)
      ), 0) AS platform_income_usd,
      coalesce(sum(coalesce(rc.commission_diamonds,0)*coalesce(nullif(e.diamond_to_usd_rate,0),0.01)),0) AS referral_income_usd,
      coalesce(sum(coalesce(e.withholding_amount_usd, 0)::numeric), 0) AS withholding_usd,
      coalesce(sum(coalesce(e.author_net_payout_usd, 0)::numeric), 0) AS author_net_payout_usd,
      coalesce(sum(coalesce(e.author_net_payout_usd, 0)::numeric)
        FILTER (WHERE e.earning_status IN ('pending', 'available')), 0) AS pending_payout_usd,
      coalesce(sum(coalesce(e.author_net_payout_usd, 0)::numeric)
        FILTER (WHERE e.earning_status = 'paid'), 0) AS paid_payout_usd
    FROM public.author_earnings e
    LEFT JOIN public.shadow_referral_commissions_v1 rc
      ON rc.source_unlock_key = e.unlock_transaction_id::text
      AND rc.reader_id = e.reader_id AND rc.author_id = e.author_id
      AND rc.actual_paid_diamonds = e.paid_diamonds
      AND rc.net_author_income_diamonds = e.author_earned_diamonds
      AND e.metadata->'shadow_referral_v1'->'commission_diamonds' = to_jsonb(rc.commission_diamonds)
    WHERE e.currency = 'diamond'
      AND e.source_type = 'diamond_unlock'
      AND e.earning_status <> 'void'
      AND (p_from IS NULL OR e.created_at >= p_from)
      AND (p_to IS NULL OR e.created_at < p_to)
  ),
  orders AS (
    SELECT
      count(DISTINCT nullif(btrim(p.purchase_key::text), ''))::bigint AS order_count
    FROM public.story_reading_income_transactions p
    WHERE p.currency = 'diamond'
      AND p.income_status <> 'void'
      AND (p_from IS NULL OR p.created_at >= p_from)
      AND (p_to IS NULL OR p.created_at < p_to)
  ),
  totals AS (
    SELECT
      e.*,
      o.order_count,
      greatest(0::numeric, e.gross_sales_usd - e.distributable_revenue_usd) AS direct_cost_usd,
      e.distributable_revenue_usd - e.author_earnings_usd - e.platform_income_usd - e.referral_income_usd AS reconciliation_difference_usd
    FROM earnings e CROSS JOIN orders o
  )
  SELECT jsonb_build_object(
    'source', 'episode_sales',
    'gross_sales_usd', round(t.gross_sales_usd, 3),
    'direct_cost_usd', round(t.direct_cost_usd, 3),
    'distributable_revenue_usd', round(t.distributable_revenue_usd, 3),
    'platform_income_usd', round(t.platform_income_usd, 3),
    'author_earnings_usd', round(t.author_earnings_usd, 3),
    'referral_income_usd', round(t.referral_income_usd, 3),
    'author_net_payout_usd', round(t.author_net_payout_usd, 3),
    'withholding_usd', round(t.withholding_usd, 3),
    'pending_payout_usd', round(t.pending_payout_usd, 3),
    'paid_payout_usd', round(t.paid_payout_usd, 3),
    'order_count', t.order_count,
    'earning_row_count', t.earning_row_count,
    'order_count_source', 'story_reading_income_transactions',
    'revenue_source', 'author_earnings',
    'reconciliation_status', CASE
      WHEN abs(t.reconciliation_difference_usd) <= 0.000001 THEN 'passed'
      ELSE 'failed'
    END,
    'reconciliation_difference_usd', round(t.reconciliation_difference_usd, 6)
  ) INTO v_result
  FROM totals t;

  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_admin_episode_income_summary_referral_v2(timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
