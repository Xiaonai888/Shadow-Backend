-- Read-only deployment verification; no counter calls or table scans.
BEGIN READ ONLY;
SET LOCAL statement_timeout='15s';
SELECT p.oid::regprocedure::text AS function_signature, pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('record_episode_view_v2','record_episode_view_integrity_v1','prune_episode_view_integrity_receipts_v1','record_reader_story_episode_daily');
SELECT jobid,jobname,schedule,active,command FROM cron.job WHERE jobname LIKE '%view_integrity%';
SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('episode_view_integrity_receipts','episode_view_logs','reader_story_episode_daily') ORDER BY table_name,ordinal_position;
SELECT schemaname,tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename IN ('episode_view_integrity_receipts','episode_view_logs','reader_story_episode_daily');
COMMIT;
