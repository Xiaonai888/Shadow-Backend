WITH checks AS (
  SELECT '01_INSTALLATION' AS section,jsonb_build_object(
    'worker_instrumented',COALESCE((SELECT prosrc LIKE '%record_story_publish_attempt_v1%' FROM pg_proc WHERE oid=to_regprocedure('public.publish_due_shadow_story_episodes(integer)')),false),
    'resolution_rpc',to_regprocedure('public.resolve_story_publish_alerts_v1(integer)') IS NOT NULL,
    'reconcile_rpc',to_regprocedure('public.reconcile_story_publish_alerts_v1(integer)') IS NOT NULL,
    'cleanup_rpc',to_regprocedure('public.cleanup_story_publish_diagnostics_v1(integer)') IS NOT NULL,
    'watchdog_rpc',to_regprocedure('public.run_story_publish_watchdog_v1()') IS NOT NULL,
    'inbox_rpc',to_regprocedure('public.get_story_publish_admin_messages_v1(text,integer,boolean)') IS NOT NULL,
    'capture_trigger',EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.episodes'::regclass AND tgname='shadow_capture_story_publish_recovery_v1' AND tgenabled IN ('O','A')),
    'inbox_trigger',EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.story_publish_alert_outbox_v1'::regclass AND tgname='shadow_publish_alert_inbox_v1' AND tgenabled IN ('O','A')),
    'publish_crons',(SELECT count(*) FROM cron.job WHERE active AND command ILIKE '%publish_due_shadow_story_episodes%'),
    'watchdog_crons',(SELECT count(*) FROM cron.job WHERE active AND command ILIKE '%run_story_publish_watchdog_v1%'),
    'watchdog_schedule_correct',EXISTS(SELECT 1 FROM cron.job WHERE active AND jobname='shadow-story-publish-watchdog-v1' AND schedule='*/5 * * * *'),
    'anon_watchdog_execute',has_function_privilege('anon','public.run_story_publish_watchdog_v1()','EXECUTE'),
    'authenticated_watchdog_execute',has_function_privilege('authenticated','public.run_story_publish_watchdog_v1()','EXECUTE'),
    'anon_incident_read',has_table_privilege('anon','public.story_publish_watchdog_incidents_v1','SELECT'),
    'authenticated_incident_read',has_table_privilege('authenticated','public.story_publish_watchdog_incidents_v1','SELECT')) AS result
  UNION ALL SELECT '02_WATCHDOG_STATE',COALESCE((SELECT to_jsonb(s)||jsonb_build_object('heartbeat_stale',s.checked_at IS NULL OR s.checked_at<now()-interval '10 minutes') FROM public.story_publish_watchdog_state_v1 s WHERE id=1),'{}'::jsonb)
  UNION ALL SELECT '03_OPEN_INCIDENTS',COALESCE((SELECT jsonb_agg(to_jsonb(i)) FROM public.story_publish_watchdog_incidents_v1 i WHERE resolved_at IS NULL),'[]'::jsonb)
  UNION ALL SELECT '04_ALERT_STATES',jsonb_build_object('pending',count(*) FILTER(WHERE delivery_state='pending'),'sent',count(*) FILTER(WHERE delivery_state='sent'),'failed',count(*) FILTER(WHERE delivery_state='failed'),'resolved',count(*) FILTER(WHERE resolved_at IS NOT NULL),'unresolved',count(*) FILTER(WHERE resolved_at IS NULL)) FROM public.story_publish_alert_outbox_v1
  UNION ALL SELECT '05_QUEUE_STATES',COALESCE((SELECT jsonb_object_agg(state,n) FROM (SELECT state,count(*) n FROM public.story_publish_recovery_v1 GROUP BY state) q),'{}'::jsonb)
  UNION ALL SELECT '06_RECENT_CRONS',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.start_time DESC) FROM (SELECT j.jobname,r.status,r.start_time,r.end_time FROM cron.job j JOIN cron.job_run_details r USING(jobid) WHERE j.jobname IN ('shadow-story-scheduled-episode-release','shadow-story-publish-watchdog-v1') ORDER BY r.start_time DESC LIMIT 12) x),'[]'::jsonb)
  UNION ALL SELECT '07_FAILED_ATTEMPT_WITHOUT_ALERT',jsonb_build_object('count',count(*)) FROM public.story_publish_attempt_diagnostics_v1 d WHERE d.outcome='failed' AND NOT EXISTS(SELECT 1 FROM public.story_publish_alert_outbox_v1 a WHERE a.trace_id=d.trace_id)
)
SELECT section,result FROM checks ORDER BY section;
