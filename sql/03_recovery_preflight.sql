-- Read-only: inspect live counting rules before designing any recovery mutation.
BEGIN READ ONLY;
SET LOCAL statement_timeout='15s';
SELECT p.oid::regprocedure::text AS function_name, pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('record_episode_view_v2','record_episode_view_integrity_v1');
COMMIT;
