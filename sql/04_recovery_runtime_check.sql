-- Read-only, bounded metadata and cached report checks. No replay or counter changes.
BEGIN READ ONLY;
SET LOCAL statement_timeout='15s';
SELECT jobid,jobname,schedule,active,command FROM cron.job WHERE jobname='episode_view_integrity_receipts_daily_v1';
SELECT report_day,checked_at,report FROM public.episode_view_integrity_daily_reports ORDER BY report_day DESC LIMIT 3;
SELECT table_name,column_name,data_type,column_default FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('episode_view_logs','episode_view_integrity_receipts','reader_story_episode_daily') ORDER BY table_name,ordinal_position;
COMMIT;
