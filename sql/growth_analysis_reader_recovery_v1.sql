-- NEW, staging only until reviewed. No writes to existing data, no new table,
-- no index creation and no trigger. Uses existing reader_daily_activity unique
-- (activity_date,user_id) and users(id,created_at) from current main.
-- Exact daily observed counts; history is explicitly limited to 180 days.
-- 90+ is observed inactivity of 90-179 days, not a complete lifetime count.
-- New means registered and observed reading on that day, not first-ever read.
-- Before release: inspect actual indexes, EXPLAIN on staging, test privilege
-- grants, output and latency. Never run this script as a production test.
BEGIN;
CREATE FUNCTION public.get_shadow_growth_reader_day_v1(p_day date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Phnom_Penh')::date;
  v_start timestamptz;
  v_end timestamptz;
  v_active bigint;
  v_registered bigint;
  v_new bigint;
  v_returning bigint;
  v_recovered bigint;
  v_7_29 bigint;
  v_30_89 bigint;
  v_90_plus bigint;
  v_unknown bigint;
  v_history_count bigint;
  v_has_user_index boolean;
  v_reason text := NULL;
  v_method text := 'none';
BEGIN
  IF p_day IS NULL OR p_day >= v_today OR p_day < v_today - 90 THEN
    RAISE EXCEPTION 'GROWTH_DATE_OUT_OF_RANGE' USING ERRCODE = '22023';
  END IF;
  v_start := p_day::timestamp AT TIME ZONE 'Asia/Phnom_Penh';
  v_end := (p_day + 1)::timestamp AT TIME ZONE 'Asia/Phnom_Penh';

  -- Existing daily count pattern, one completed date only, no raw rows leave DB.
  SELECT count(*) INTO v_active
  FROM public.reader_daily_activity a
  WHERE a.activity_date = p_day AND a.user_id IS NOT NULL;
  SELECT count(*) INTO v_registered
  FROM public.users u
  WHERE u.created_at >= v_start AND u.created_at < v_end;

  IF v_active = 0 THEN
    v_new := 0; v_returning := 0; v_recovered := 0;
    v_7_29 := 0; v_30_89 := 0; v_90_plus := 0; v_unknown := 0;
    v_method := 'empty_day';
  ELSIF v_active > 10000 THEN
    v_reason := 'ACTIVE_COHORT_LIMIT';
  ELSE
    -- Only use per-reader predecessor probes when a suitable leading B-tree
    -- index already exists; don't assume the date-first unique index suffices.
    SELECT EXISTS (
      SELECT 1 FROM pg_index i
      JOIN pg_class ix ON ix.oid = i.indexrelid
      JOIN pg_am am ON am.oid = ix.relam
      JOIN pg_attribute au ON au.attrelid = i.indrelid AND au.attname = 'user_id'
      JOIN pg_attribute ad ON ad.attrelid = i.indrelid AND ad.attname = 'activity_date'
      WHERE i.indrelid = 'public.reader_daily_activity'::regclass
        AND i.indisvalid AND i.indisready AND i.indpred IS NULL
        AND i.indexprs IS NULL AND i.indnkeyatts >= 2
        AND am.amname = 'btree'
        AND i.indkey[0] = au.attnum AND i.indkey[1] = ad.attnum
    ) INTO v_has_user_index;

    IF v_has_user_index THEN
      v_method := 'indexed_predecessor';
    ELSE
      -- Bound the alternative by date and rows before calculating anything.
      -- If over budget, report recovery unknown; never return sampled counts.
      SELECT count(*) INTO v_history_count
      FROM (
        SELECT h.activity_date, h.user_id
        FROM public.reader_daily_activity h
        WHERE h.activity_date >= p_day - 180 AND h.activity_date < p_day
        ORDER BY h.activity_date, h.user_id
        LIMIT 100001
      ) limited_history;
      IF v_history_count > 100000 THEN
        v_reason := 'HISTORY_BUDGET_EXCEEDED';
      ELSE
        v_method := 'bounded_history';
      END IF;
    END IF;

    IF v_reason IS NULL THEN
      -- Both branches use the same category definitions. Returning includes
      -- recovered. A reader without observed prior history is NOT labeled new
      -- unless their account was registered on this day and they actually read.
      IF v_method = 'indexed_predecessor' THEN
        WITH cohort AS (
          SELECT a.user_id, prior.activity_date AS previous_day,
                 (u.created_at >= v_start AND u.created_at < v_end) AS registered_today
          FROM public.reader_daily_activity a
          LEFT JOIN public.users u ON u.id = a.user_id
          LEFT JOIN LATERAL (
            SELECT h.activity_date FROM public.reader_daily_activity h
            WHERE h.user_id = a.user_id
              AND h.activity_date >= p_day - 180 AND h.activity_date < p_day
            ORDER BY h.activity_date DESC LIMIT 1
          ) prior ON true
          WHERE a.activity_date = p_day AND a.user_id IS NOT NULL
        )
        SELECT count(*) FILTER (WHERE previous_day IS NULL AND registered_today),
               count(*) FILTER (WHERE previous_day IS NOT NULL),
               count(*) FILTER (WHERE p_day - previous_day >= 8),
               count(*) FILTER (WHERE p_day - previous_day BETWEEN 8 AND 30),
               count(*) FILTER (WHERE p_day - previous_day BETWEEN 31 AND 90),
               count(*) FILTER (WHERE p_day - previous_day >= 91)
        INTO v_new, v_returning, v_recovered, v_7_29, v_30_89, v_90_plus
        FROM cohort;
      ELSE
        WITH recent AS MATERIALIZED (
          SELECT h.user_id, h.activity_date
          FROM public.reader_daily_activity h
          WHERE h.activity_date >= p_day - 180 AND h.activity_date < p_day
          ORDER BY h.activity_date, h.user_id
          LIMIT 100000
        ), prior AS (
          SELECT r.user_id, max(r.activity_date) AS previous_day
          FROM recent r WHERE r.user_id IS NOT NULL GROUP BY r.user_id
        ), cohort AS (
          SELECT a.user_id, prior.previous_day,
                 (u.created_at >= v_start AND u.created_at < v_end) AS registered_today
          FROM public.reader_daily_activity a
          LEFT JOIN public.users u ON u.id = a.user_id
          LEFT JOIN prior ON prior.user_id = a.user_id
          WHERE a.activity_date = p_day AND a.user_id IS NOT NULL
        )
        SELECT count(*) FILTER (WHERE previous_day IS NULL AND registered_today),
               count(*) FILTER (WHERE previous_day IS NOT NULL),
               count(*) FILTER (WHERE p_day - previous_day >= 8),
               count(*) FILTER (WHERE p_day - previous_day BETWEEN 8 AND 30),
               count(*) FILTER (WHERE p_day - previous_day BETWEEN 31 AND 90),
               count(*) FILTER (WHERE p_day - previous_day >= 91)
        INTO v_new, v_returning, v_recovered, v_7_29, v_30_89, v_90_plus
        FROM cohort;
      END IF;
      v_unknown := v_active - v_new - v_returning;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'date', p_day, 'source', 'reader_daily_activity',
    'active_readers', v_active, 'registrations', v_registered,
    'new_readers', v_new, 'returning_readers', v_returning,
    'recovered_readers', v_recovered, 'unclassified_readers', v_unknown,
    'recovered_7_29', v_7_29, 'recovered_30_89', v_30_89,
    'recovered_90_plus', v_90_plus, 'lookback_days', 180,
    'history_method', v_method, 'partial_reason', v_reason,
    'coverage', CASE WHEN v_reason IS NULL THEN 'observed_history' ELSE 'partial' END
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.get_shadow_growth_reader_day_v1(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_shadow_growth_reader_day_v1(date) TO service_role;
COMMIT;
-- Rollback (only if this new function was installed): DROP FUNCTION
-- public.get_shadow_growth_reader_day_v1(date); no existing data is affected.
