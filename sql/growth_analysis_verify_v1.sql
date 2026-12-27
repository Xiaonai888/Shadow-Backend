-- Read-only verification. No RPC execution, no writes, no raw activity scans.
SELECT name, to_regclass('public.' || name) IS NOT NULL AS present
FROM (VALUES ('shadow_growth_daily_snapshots'),('shadow_growth_reader_retention'),('shadow_growth_problem_memory'),('shadow_growth_action_center')) AS t(name);
SELECT name, to_regprocedure('public.' || name) IS NOT NULL AS present
FROM (VALUES ('get_shadow_growth_reader_day_v1(date)'),('get_shadow_growth_retention_v1(date)'),('cleanup_shadow_growth_snapshots_v1()'),('observe_shadow_growth_problems_v1(date,jsonb)')) AS t(name);
SELECT relname, relrowsecurity AS rls_enabled FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relname IN ('shadow_growth_daily_snapshots','shadow_growth_reader_retention','shadow_growth_problem_memory','shadow_growth_action_center');
SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename IN ('reader_daily_activity','shadow_growth_reader_retention');
