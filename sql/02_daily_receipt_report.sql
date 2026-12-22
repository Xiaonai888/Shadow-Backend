-- Stage 4A: one bounded daily receipt report, no automatic replay.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $$ BEGIN
 IF to_regclass('public.episode_view_integrity_receipts') IS NULL OR to_regprocedure('public.prune_episode_view_integrity_receipts_v1(integer)') IS NULL THEN RAISE EXCEPTION 'STAGE3_REQUIRED'; END IF;
 IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname='episode_view_integrity_receipts_daily_v1' AND active) THEN RAISE EXCEPTION 'STAGE3_JOB_REQUIRED'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.episode_view_integrity_daily_reports (
 report_day date PRIMARY KEY,
 checked_at timestamptz NOT NULL DEFAULT now(),
 report jsonb NOT NULL
);
ALTER TABLE public.episode_view_integrity_daily_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.episode_view_integrity_daily_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.episode_view_integrity_daily_reports TO service_role;
CREATE OR REPLACE FUNCTION public.build_episode_view_integrity_report_v1() RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE d date := (now() AT TIME ZONE 'Asia/Phnom_Penh')::date-1;
 a timestamptz; b timestamptz; payload jsonb;
BEGIN
 IF NOT pg_catalog.pg_try_advisory_xact_lock(712553807) THEN RETURN; END IF;
 IF EXISTS (SELECT 1 FROM public.episode_view_integrity_daily_reports WHERE report_day=d) THEN RETURN; END IF;
 a := d::timestamp AT TIME ZONE 'Asia/Phnom_Penh'; b := (d+1)::timestamp AT TIME ZONE 'Asia/Phnom_Penh';
 WITH sample AS MATERIALIZED (
 SELECT result FROM public.episode_view_integrity_receipts WHERE created_at>=a AND created_at<b ORDER BY created_at LIMIT 10001
 ) SELECT jsonb_build_object('coverage','terminal_receipts_only','sample_capped',count(*)>10000,'sample_rows',count(*),'counted',count(*) FILTER (WHERE result->>'counted'='true'),'not_counted',count(*) FILTER (WHERE result->>'counted'='false'),'missing_views',NULL,'accuracy',NULL,'recovery_enabled',false) INTO payload FROM sample;
 INSERT INTO public.episode_view_integrity_daily_reports(report_day,report) VALUES(d,payload) ON CONFLICT(report_day) DO NOTHING;
 DELETE FROM public.episode_view_integrity_daily_reports WHERE report_day<d-89;
END $$;
REVOKE ALL ON FUNCTION public.build_episode_view_integrity_report_v1() FROM PUBLIC,anon,authenticated;
-- Reuse existing named cron job and its schedule, not a second job.
DO $$ DECLARE s text; BEGIN
 SELECT schedule INTO STRICT s FROM cron.job WHERE jobname='episode_view_integrity_receipts_daily_v1';
 PERFORM cron.schedule('episode_view_integrity_receipts_daily_v1',s,'SELECT public.build_episode_view_integrity_report_v1(); SELECT public.prune_episode_view_integrity_receipts_v1(5000);');
END $$;
COMMIT;
SELECT 'STAGE4A_REPORT_READY' AS status;
