-- New version only. Keep legacy production function unchanged until integration.
-- Allocation report uses original sale commission for non-void earnings; refund cohort is separately reported.
BEGIN;
CREATE OR REPLACE FUNCTION public.get_admin_episode_sales_page_referral_v2(p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_q text DEFAULT ''::text, p_status text DEFAULT 'all'::text, p_sort text DEFAULT 'latest_desc'::text, p_page integer DEFAULT 1, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_q text := lower(btrim(coalesce(p_q, '')));
  v_status text := lower(btrim(coalesce(p_status, 'all')));
  v_sort text := lower(btrim(coalesce(p_sort, 'latest_desc')));
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 20));
  v_requested_page integer := greatest(1, coalesce(p_page, 1));
  v_page integer;
  v_total bigint;
  v_rows jsonb;
BEGIN
  IF v_status NOT IN ('all', 'pending', 'available', 'paid', 'unknown') THEN
    RAISE EXCEPTION 'Invalid payout status' USING ERRCODE = '22023';
  END IF;

  IF v_sort NOT IN (
    'latest_desc', 'latest_asc',
    'paid_diamonds_desc', 'paid_diamonds_asc',
    'author_earnings_desc', 'author_earnings_asc',
    'platform_income_desc', 'platform_income_asc'
  ) THEN
    RAISE EXCEPTION 'Invalid episode sales sort' USING ERRCODE = '22023';
  END IF;

  IF p_from IS NOT NULL AND p_to IS NOT NULL AND p_from >= p_to THEN
    RAISE EXCEPTION 'Invalid date range' USING ERRCODE = '22023';
  END IF;

  WITH candidate AS MATERIALIZED (
    SELECT
      p.purchase_key,
      p.created_at,
      p.paid_diamonds,
      p.diamond_to_usd_rate,
      p.reader_id,
      p.story_id,
      p.author_id,
      p.package_key,
      CASE
        WHEN nullif(btrim(to_jsonb(p.metadata)->>'purchase_key'), '') IS NOT NULL
          THEN btrim(to_jsonb(p.metadata)->>'purchase_key')
        ELSE regexp_replace(p.purchase_key::text, '^diamond-unlock:', '')
      END AS raw_purchase_key
    FROM public.story_reading_income_transactions p
    WHERE p.currency = 'diamond'
      AND p.income_status IS DISTINCT FROM 'void'
      AND (p_from IS NULL OR p.created_at >= p_from)
      AND (p_to IS NULL OR p.created_at < p_to)
  ),
  enriched AS MATERIALIZED (
    SELECT
      c.purchase_key,
      c.created_at,
      coalesce(c.paid_diamonds, 0) AS paid_diamonds,
      coalesce(e.author_earnings_usd, 0) AS author_earnings_usd,
      coalesce(e.platform_income_usd, 0) AS platform_income_usd,
      CASE
        WHEN e.earning_count = 0 THEN 'unknown'
        WHEN e.paid_count = e.earning_count THEN 'paid'
        WHEN e.pending_count > 0 THEN 'pending'
        WHEN e.available_count > 0 THEN 'available'
        ELSE coalesce(e.first_status, 'unknown')
      END AS payout_status,
      lower(concat_ws(' ',
        c.purchase_key::text,
        c.raw_purchase_key,
        u.name,
        u.username,
        u.email,
        st.title,
        a.page_name,
        a.page_username,
        coalesce(nullif(c.package_key::text, ''), 'single'),
        ep.episode_text
      )) AS search_text
    FROM candidate c
    LEFT JOIN public.users u ON u.id = c.reader_id
    LEFT JOIN public.stories st ON st.id = c.story_id
    LEFT JOIN public.author_pages a ON a.id = c.author_id
    LEFT JOIN LATERAL (
      SELECT
        count(*) AS earning_count,
        count(*) FILTER (WHERE ae.earning_status = 'paid') AS paid_count,
        count(*) FILTER (WHERE ae.earning_status = 'pending') AS pending_count,
        count(*) FILTER (WHERE ae.earning_status = 'available') AS available_count,
        (array_agg(ae.earning_status ORDER BY ae.created_at DESC, ae.id DESC))[1] AS first_status,
        round(coalesce(sum(
          coalesce(ae.author_earned_diamonds, 0) *
          coalesce(nullif(ae.diamond_to_usd_rate, 0), nullif(c.diamond_to_usd_rate, 0), 0.01)
        ), 0), 2) AS author_earnings_usd,
        round(coalesce(sum(
          coalesce(ae.platform_earned_diamonds, 0) *
          coalesce(nullif(ae.diamond_to_usd_rate, 0), nullif(c.diamond_to_usd_rate, 0), 0.01)
        ), 0), 2) AS platform_income_usd
      FROM public.author_earnings ae
      WHERE ae.currency = 'diamond'
        AND ae.source_type = 'diamond_unlock'
        AND ae.earning_status IS DISTINCT FROM 'void'
        AND (to_jsonb(ae.metadata)->>'purchase_key') = c.raw_purchase_key
        AND (p_from IS NULL OR ae.created_at >= p_from)
        AND (p_to IS NULL OR ae.created_at < p_to)
    ) e ON true
    LEFT JOIN LATERAL (
      SELECT string_agg(concat_ws(' ',
        coalesce(episode.episode_number::text, to_jsonb(unlock.metadata)->>'episode_number', '0'),
        coalesce(episode.title, to_jsonb(unlock.metadata)->>'episode_title', '')
      ), ' ') AS episode_text
      FROM public.episode_unlock_transactions unlock
      LEFT JOIN public.episodes episode ON episode.id = unlock.episode_id
      WHERE v_q <> ''
        AND unlock.currency = 'diamond'
        AND unlock.transaction_type = 'unlock'
        AND (to_jsonb(unlock.metadata)->>'purchase_key') = c.raw_purchase_key
        AND (p_from IS NULL OR unlock.created_at >= p_from)
        AND (p_to IS NULL OR unlock.created_at < p_to)
    ) ep ON true
  ),
  matches AS MATERIALIZED (
    SELECT *
    FROM enriched e
    WHERE (v_status = 'all' OR e.payout_status = v_status)
      AND (v_q = '' OR strpos(e.search_text, v_q) > 0)
  ),
  totals AS (
    SELECT count(*) AS total FROM matches
  ),
  paging AS (
    SELECT least(
      v_requested_page,
      greatest(1, ceil(total::numeric / v_limit)::integer)
    ) AS safe_page FROM totals
  ),
  ranked AS (
    SELECT
      m.purchase_key,
      row_number() OVER (ORDER BY
        CASE WHEN v_sort = 'latest_asc' THEN m.created_at END ASC NULLS LAST,
        CASE WHEN v_sort = 'latest_desc' THEN m.created_at END DESC NULLS LAST,
        CASE WHEN v_sort = 'paid_diamonds_asc' THEN m.paid_diamonds END ASC NULLS LAST,
        CASE WHEN v_sort = 'paid_diamonds_desc' THEN m.paid_diamonds END DESC NULLS LAST,
        CASE WHEN v_sort = 'author_earnings_asc' THEN m.author_earnings_usd END ASC NULLS LAST,
        CASE WHEN v_sort = 'author_earnings_desc' THEN m.author_earnings_usd END DESC NULLS LAST,
        CASE WHEN v_sort = 'platform_income_asc' THEN m.platform_income_usd END ASC NULLS LAST,
        CASE WHEN v_sort = 'platform_income_desc' THEN m.platform_income_usd END DESC NULLS LAST,
        m.created_at DESC,
        m.purchase_key ASC
      ) AS row_number
    FROM matches m
  ),
  page_ids AS (
    SELECT r.purchase_key, r.row_number
    FROM ranked r
    WHERE r.row_number > (SELECT (safe_page::bigint - 1) * v_limit FROM paging)
      AND r.row_number <= (SELECT safe_page::bigint * v_limit FROM paging)
  )
  SELECT
    (SELECT total FROM totals),
    (SELECT safe_page FROM paging),
    coalesce((
      SELECT jsonb_agg(to_jsonb(p) || jsonb_build_object(
        'referral_income_usd', ref.referral_income_usd,
        'referral_diamonds', ref.referral_diamonds) ORDER BY ids.row_number)
      FROM page_ids ids
      JOIN public.story_reading_income_transactions p
        ON p.purchase_key = ids.purchase_key
      LEFT JOIN LATERAL (
        SELECT coalesce(sum(rc.commission_diamonds),0) AS referral_diamonds,
          round(coalesce(sum(rc.commission_diamonds*coalesce(nullif(ae.diamond_to_usd_rate,0),0.01)),0),3) AS referral_income_usd
        FROM public.author_earnings ae
        LEFT JOIN public.shadow_referral_commissions_v1 rc
      ON rc.source_unlock_key = ae.unlock_transaction_id::text
      AND rc.reader_id = ae.reader_id AND rc.author_id = ae.author_id
      AND rc.actual_paid_diamonds = ae.paid_diamonds
      AND rc.net_author_income_diamonds = ae.author_earned_diamonds
      AND ae.metadata->'shadow_referral_v1'->'commission_diamonds' = to_jsonb(rc.commission_diamonds)
        WHERE ae.currency='diamond' AND ae.source_type='diamond_unlock' AND ae.earning_status IS DISTINCT FROM 'void'
          AND ae.reader_id=p.reader_id AND ae.story_id=p.story_id AND ae.author_id=p.author_id
          AND ae.metadata->>'purchase_key'=coalesce(nullif(btrim(p.metadata->>'purchase_key'),''),regexp_replace(p.purchase_key::text,'^diamond-unlock:',''))
          AND (p_from IS NULL OR ae.created_at>=p_from) AND (p_to IS NULL OR ae.created_at<p_to)
      ) ref ON true
    ), '[]'::jsonb)
  INTO v_total, v_page, v_rows;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'pagination', jsonb_build_object(
      'page', v_page,
      'limit', v_limit,
      'total', v_total,
      'total_pages', greatest(1, ceil(v_total::numeric / v_limit)::integer),
      'has_prev', v_page > 1,
      'has_next', v_page < greatest(1, ceil(v_total::numeric / v_limit)::integer)
    )
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.get_admin_episode_sales_page_referral_v2(timestamptz,timestamptz,text,text,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
