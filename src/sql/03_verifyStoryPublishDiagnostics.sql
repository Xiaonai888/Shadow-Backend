WITH checks AS (
  SELECT '01_INSTALLATION' AS section, jsonb_build_object(
    'attempt_table_exists',to_regclass('public.story_publish_attempt_diagnostics_v1') IS NOT NULL,
    'outbox_exists',to_regclass('public.story_publish_alert_outbox_v1') IS NOT NULL,
    'attempt_rls',(SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.story_publish_attempt_diagnostics_v1')),
    'outbox_rls',(SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.story_publish_alert_outbox_v1')),
    'anon_can_read_attempts',has_table_privilege('anon','public.story_publish_attempt_diagnostics_v1','SELECT'),
    'authenticated_can_read_attempts',has_table_privilege('authenticated','public.story_publish_attempt_diagnostics_v1','SELECT'),
    'anon_can_read_outbox',has_table_privilege('anon','public.story_publish_alert_outbox_v1','SELECT'),
    'authenticated_can_read_outbox',has_table_privilege('authenticated','public.story_publish_alert_outbox_v1','SELECT'),
    'record_function_exists',to_regprocedure('public.record_story_publish_attempt_v1(uuid,text,jsonb,jsonb)') IS NOT NULL,
    'worker_instrumented',COALESCE((SELECT prosrc LIKE '%record_story_publish_attempt_v1%' AND prosrc LIKE '%EPISODE_VERIFY%' AND prosrc LIKE '%CACHE_VERIFY%' FROM pg_proc WHERE oid=to_regprocedure('public.publish_due_shadow_story_episodes(integer)')),false),
    'capture_trigger_enabled',EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.episodes'::regclass AND tgname='shadow_capture_story_publish_recovery_v1' AND tgenabled IN ('O','A')),
    'active_publish_crons',(SELECT count(*) FROM cron.job WHERE active AND command ILIKE '%publish_due_shadow_story_episodes%'),
    'monitor_rpc_exists',to_regprocedure('public.get_story_publish_recovery_monitor_v1(date,date,text,integer)') IS NOT NULL
  ) AS result
  UNION ALL
  SELECT '02_QUEUE_STATES',COALESCE((SELECT jsonb_object_agg(state,n) FROM (SELECT state,count(*) n FROM public.story_publish_recovery_v1 GROUP BY state) x),'{}'::jsonb)
  UNION ALL
  SELECT '03_DIAGNOSTICS_COUNTS',COALESCE((SELECT jsonb_object_agg(outcome,n) FROM (SELECT outcome,count(*) n FROM public.story_publish_attempt_diagnostics_v1 GROUP BY outcome) x),'{}'::jsonb)
  UNION ALL
  SELECT '04_ALERT_QUEUE',COALESCE((SELECT jsonb_object_agg(delivery_state,n) FROM (SELECT delivery_state,count(*) n FROM public.story_publish_alert_outbox_v1 GROUP BY delivery_state) x),'{}'::jsonb)
  UNION ALL
  SELECT '05_TERMINAL_ATTEMPTS_MISSING_ALERT',jsonb_build_object('count',count(*))
  FROM public.story_publish_attempt_diagnostics_v1 d
  WHERE d.outcome='failed' AND NOT EXISTS(SELECT 1 FROM public.story_publish_alert_outbox_v1 a WHERE a.trace_id=d.trace_id)
  UNION ALL
  SELECT '06_RECENT_ATTEMPTS',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.recorded_at DESC) FROM (SELECT trace_id,episode_id,story_id,due_at,attempt_number,attempted_at,recorded_at,outcome,failed_stage,error_code,sqlstate,expected,observed,persisted_after_transaction FROM public.story_publish_attempt_diagnostics_v1 ORDER BY recorded_at DESC LIMIT 10) x),'[]'::jsonb)
  UNION ALL
  SELECT '07_RECENT_CRON',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.start_time DESC) FROM (SELECT j.jobname,d.status,d.start_time,d.end_time FROM cron.job_run_details d JOIN cron.job j ON j.jobid=d.jobid WHERE j.command ILIKE '%publish_due_shadow_story_episodes%' ORDER BY d.start_time DESC LIMIT 5) x),'[]'::jsonb)
)
SELECT section,result FROM checks ORDER BY section;
