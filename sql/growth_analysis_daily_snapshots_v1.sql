-- Batch 04: staging migration, after Batch 03. Aggregate storage only.
-- No changes to original activity, user data, tracking, indexes or triggers.
-- Run role/EXPLAIN/latency checks on staging before production installation.
BEGIN;
CREATE TABLE public.shadow_growth_daily_snapshots (
  snapshot_date date PRIMARY KEY,
  captured_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source = 'reader_daily_activity'),
  coverage text NOT NULL CHECK (coverage IN ('observed_history','partial')),
  history_method text NOT NULL CHECK (history_method IN ('indexed_predecessor','bounded_history','empty_day','none')),
  partial_reason text,
  lookback_days integer NOT NULL CHECK (lookback_days = 180),
  active_readers bigint NOT NULL CHECK (active_readers >= 0),
  registrations bigint NOT NULL CHECK (registrations >= 0),
  new_readers bigint CHECK (new_readers >= 0),
  returning_readers bigint CHECK (returning_readers >= 0),
  recovered_readers bigint CHECK (recovered_readers >= 0),
  unclassified_readers bigint CHECK (unclassified_readers >= 0),
  recovered_7_29 bigint CHECK (recovered_7_29 >= 0),
  recovered_30_89 bigint CHECK (recovered_30_89 >= 0),
  recovered_90_plus bigint CHECK (recovered_90_plus >= 0),
  CHECK (
    (coverage = 'partial' AND history_method = 'none'
      AND partial_reason IS NOT NULL
      AND partial_reason IN ('ACTIVE_COHORT_LIMIT','HISTORY_BUDGET_EXCEEDED')
      AND (partial_reason <> 'ACTIVE_COHORT_LIMIT' OR active_readers > 10000)
      AND new_readers IS NULL AND returning_readers IS NULL AND recovered_readers IS NULL
      AND unclassified_readers IS NULL AND recovered_7_29 IS NULL
      AND recovered_30_89 IS NULL AND recovered_90_plus IS NULL)
    OR
    (coverage = 'observed_history' AND partial_reason IS NULL AND history_method <> 'none'
      AND active_readers <= 10000 AND (history_method = 'empty_day') = (active_readers = 0)
      AND new_readers IS NOT NULL AND returning_readers IS NOT NULL AND recovered_readers IS NOT NULL
      AND unclassified_readers IS NOT NULL AND recovered_7_29 IS NOT NULL
      AND recovered_30_89 IS NOT NULL AND recovered_90_plus IS NOT NULL
      AND new_readers + returning_readers + unclassified_readers = active_readers
      AND new_readers <= registrations AND recovered_readers <= returning_readers
      AND recovered_7_29 + recovered_30_89 + recovered_90_plus = recovered_readers)
  )
);
CREATE TABLE public.shadow_growth_reader_retention (
  cohort_date date NOT NULL,
  horizon integer NOT NULL CHECK (horizon IN (1,7,30)),
  target_date date NOT NULL CHECK (target_date = cohort_date + horizon),
  cohort_count bigint NOT NULL CHECK (cohort_count BETWEEN 0 AND 10000),
  returned_count bigint NOT NULL CHECK (returned_count BETWEEN 0 AND cohort_count),
  measured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cohort_date,horizon)
);
ALTER TABLE public.shadow_growth_daily_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_growth_reader_retention ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_growth_daily_snapshots, public.shadow_growth_reader_retention FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON public.shadow_growth_daily_snapshots, public.shadow_growth_reader_retention TO service_role;

-- One completed target date, three exact-day cohorts. Not registration retention,
-- not rolling-window retention, and not an estimate of anonymous visitors.
-- Read at most 10,001 rows per day, only if the existing unique date/user
-- B-tree is confirmed. A cap hit, missing snapshot or changed count is unknown.
CREATE FUNCTION public.get_shadow_growth_retention_v1(p_target date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, public
AS $fn$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Phnom_Penh')::date;
  v_h integer; v_day date; v_expected bigint; v_target_expected bigint;
  v_actual bigint; v_returned bigint; v_target_actual bigint;
  v_reason text; v_target_reason text; v_index boolean;
  v_saved public.shadow_growth_reader_retention%ROWTYPE;
  v_result jsonb := '[]'::jsonb;
BEGIN
  IF p_target IS NULL OR p_target >= v_today OR p_target < v_today - 90 THEN
    RAISE EXCEPTION 'GROWTH_DATE_OUT_OF_RANGE' USING ERRCODE = '22023';
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM pg_index i
    JOIN pg_class ix ON ix.oid = i.indexrelid
    JOIN pg_am am ON am.oid = ix.relam
    JOIN pg_attribute ad ON ad.attrelid = i.indrelid AND ad.attname = 'activity_date'
    JOIN pg_attribute au ON au.attrelid = i.indrelid AND au.attname = 'user_id'
    WHERE i.indrelid = 'public.reader_daily_activity'::regclass AND i.indisunique
      AND i.indisvalid AND i.indisready AND i.indpred IS NULL AND i.indexprs IS NULL
      AND i.indnkeyatts = 2 AND am.amname = 'btree'
      AND i.indkey[0] = ad.attnum AND i.indkey[1] = au.attnum
  ) INTO v_index;
  SELECT s.active_readers INTO v_target_expected FROM public.shadow_growth_daily_snapshots s
    WHERE s.snapshot_date = p_target;
  v_target_reason := CASE WHEN NOT v_index THEN 'ACTIVITY_INDEX_REQUIRED'
    WHEN v_target_expected IS NULL THEN 'TARGET_SNAPSHOT_MISSING'
    WHEN v_target_expected > 10000 THEN 'TARGET_LIMIT' ELSE NULL END;
  -- Saved results are immutable. Compute unfinished horizons only.
  FOREACH v_h IN ARRAY ARRAY[1,7,30] LOOP
    v_day := p_target - v_h;
    IF v_day < v_today - 90 THEN
      v_result := v_result || jsonb_build_array(jsonb_build_object(
        'cohort_date',v_day,'target_date',p_target,'horizon',v_h,
        'status','unavailable','reason','COHORT_EXPIRED','cohort_count',NULL,'returned_count',NULL));
      CONTINUE;
    END IF;
    v_reason := NULL;
    SELECT * INTO v_saved FROM public.shadow_growth_reader_retention r
      WHERE r.cohort_date = v_day AND r.horizon = v_h;
    IF NOT FOUND THEN
      SELECT s.active_readers INTO v_expected FROM public.shadow_growth_daily_snapshots s
        WHERE s.snapshot_date = v_day;
      v_reason := CASE WHEN v_target_reason IS NOT NULL THEN v_target_reason
        WHEN v_expected IS NULL THEN 'COHORT_SNAPSHOT_MISSING'
        WHEN v_expected > 10000 THEN 'COHORT_LIMIT' ELSE NULL END;
      IF v_reason IS NULL THEN
        -- Both sets bounded before matching. No raw reader data returned.
        WITH cohort AS MATERIALIZED (
          SELECT a.user_id FROM public.reader_daily_activity a
          WHERE a.activity_date = v_day AND a.user_id IS NOT NULL
          ORDER BY a.user_id LIMIT 10001
        ), target AS MATERIALIZED (
          SELECT a.user_id FROM public.reader_daily_activity a
          WHERE a.activity_date = p_target AND a.user_id IS NOT NULL
          ORDER BY a.user_id LIMIT 10001
        )
        SELECT (SELECT count(*) FROM cohort), (SELECT count(*) FROM target),
          (SELECT count(*) FROM cohort c JOIN target t USING (user_id))
          INTO v_actual,v_target_actual,v_returned;
        IF v_actual <> v_expected OR v_target_actual <> v_target_expected THEN
          v_reason := 'ACTIVITY_COUNT_CHANGED';
        ELSE
          INSERT INTO public.shadow_growth_reader_retention
            (cohort_date,horizon,target_date,cohort_count,returned_count)
          VALUES (v_day,v_h,p_target,v_actual,v_returned)
          ON CONFLICT (cohort_date,horizon) DO NOTHING;
          SELECT * INTO STRICT v_saved FROM public.shadow_growth_reader_retention r
            WHERE r.cohort_date = v_day AND r.horizon = v_h;
        END IF;
      END IF;
    END IF;
    IF v_reason IS NULL THEN
      v_result := v_result || jsonb_build_array(jsonb_build_object(
        'cohort_date',v_day,'target_date',p_target,'horizon',v_h,
        'status','observed','reason',NULL,'cohort_count',v_saved.cohort_count,
        'returned_count',v_saved.returned_count));
    ELSE
      v_result := v_result || jsonb_build_array(jsonb_build_object(
        'cohort_date',v_day,'target_date',p_target,'horizon',v_h,
        'status','unavailable','reason',v_reason,'cohort_count',NULL,'returned_count',NULL));
    END IF;
  END LOOP;
  RETURN v_result;
END;
$fn$;
REVOKE ALL ON FUNCTION public.get_shadow_growth_retention_v1(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_shadow_growth_retention_v1(date) TO service_role;

-- Scheduler hook: fixed 90 completed Cambodia days, no caller-selected cutoff.
-- At most 100 rows per table per invocation; concurrent invocation skips.
CREATE FUNCTION public.cleanup_shadow_growth_snapshots_v1()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, public
AS $fn$
DECLARE
  v_cutoff date := (now() AT TIME ZONE 'Asia/Phnom_Penh')::date - 90;
  v_snap integer; v_ret integer;
BEGIN
  IF NOT pg_try_advisory_xact_lock(154916, 404) THEN
    RETURN jsonb_build_object('status','busy','cutoff',v_cutoff,'snapshots_deleted',0,'retention_deleted',0,'more_pending',NULL);
  END IF;
  WITH candidates AS (
    SELECT cohort_date,horizon FROM public.shadow_growth_reader_retention
    WHERE cohort_date < v_cutoff ORDER BY cohort_date,horizon LIMIT 100 FOR UPDATE SKIP LOCKED
  ) DELETE FROM public.shadow_growth_reader_retention r USING candidates c
    WHERE r.cohort_date = c.cohort_date AND r.horizon = c.horizon;
  GET DIAGNOSTICS v_ret = ROW_COUNT;
  WITH candidates AS (
    SELECT snapshot_date FROM public.shadow_growth_daily_snapshots
    WHERE snapshot_date < v_cutoff ORDER BY snapshot_date LIMIT 100 FOR UPDATE SKIP LOCKED
  ) DELETE FROM public.shadow_growth_daily_snapshots s USING candidates c
    WHERE s.snapshot_date = c.snapshot_date;
  GET DIAGNOSTICS v_snap = ROW_COUNT;
  RETURN jsonb_build_object('status','completed','cutoff',v_cutoff,
    'snapshots_deleted',v_snap,'retention_deleted',v_ret,
    'more_pending', EXISTS (SELECT 1 FROM public.shadow_growth_daily_snapshots WHERE snapshot_date < v_cutoff)
      OR EXISTS (SELECT 1 FROM public.shadow_growth_reader_retention WHERE cohort_date < v_cutoff));
END;
$fn$;
REVOKE ALL ON FUNCTION public.cleanup_shadow_growth_snapshots_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_shadow_growth_snapshots_v1() TO service_role;
COMMIT;
