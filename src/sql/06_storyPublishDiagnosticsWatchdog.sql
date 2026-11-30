BEGIN;
SELECT pg_advisory_xact_lock(763140291);

CREATE TABLE IF NOT EXISTS public.story_publish_watchdog_incidents_v1 (
  incident_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  error_code text NOT NULL,
  first_error_code text NOT NULL,
  check_count integer NOT NULL DEFAULT 1 CHECK(check_count>0),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX IF NOT EXISTS story_publish_watchdog_single_open_v1_idx
ON public.story_publish_watchdog_incidents_v1 ((1)) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS story_publish_watchdog_resolved_v1_idx
ON public.story_publish_watchdog_incidents_v1(resolved_at) WHERE resolved_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.story_publish_watchdog_state_v1 (
  id integer PRIMARY KEY CHECK(id=1),
  installed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  checked_at timestamptz,
  health text NOT NULL DEFAULT 'initializing',
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  maintenance_errors jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_cleanup_at timestamptz
);
INSERT INTO public.story_publish_watchdog_state_v1(id) VALUES(1) ON CONFLICT(id) DO NOTHING;
ALTER TABLE public.story_publish_watchdog_incidents_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.story_publish_watchdog_state_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.story_publish_watchdog_incidents_v1,public.story_publish_watchdog_state_v1 FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.story_publish_watchdog_incidents_v1,public.story_publish_watchdog_state_v1 TO service_role;

CREATE OR REPLACE FUNCTION public.cleanup_story_publish_diagnostics_v1(p_limit integer DEFAULT 250)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp
AS $$
DECLARE v_alerts integer; v_attempts integer; v_incidents integer; v_trace_ids uuid[];
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Invalid cleanup limit' USING ERRCODE='22023';
  END IF;
  WITH candidates AS (
    SELECT a.alert_id FROM public.story_publish_alert_outbox_v1 a
    WHERE a.delivery_state='sent' AND a.resolved_at<now()-interval '30 days'
    ORDER BY a.resolved_at,a.alert_id LIMIT p_limit FOR UPDATE SKIP LOCKED
  ), removed AS (
    DELETE FROM public.story_publish_alert_outbox_v1 a USING candidates c
    WHERE a.alert_id=c.alert_id RETURNING a.trace_id
  )
  SELECT COALESCE(array_agg(trace_id),ARRAY[]::uuid[]) INTO v_trace_ids FROM removed;
  v_alerts:=cardinality(v_trace_ids);
  DELETE FROM public.story_publish_attempt_diagnostics_v1 WHERE trace_id=ANY(v_trace_ids);
  WITH candidates AS (
    SELECT d.trace_id FROM public.story_publish_attempt_diagnostics_v1 d
    WHERE d.recorded_at<now()-interval '30 days' AND d.outcome<>'failed'
      AND NOT EXISTS (SELECT 1 FROM public.story_publish_alert_outbox_v1 a WHERE a.trace_id=d.trace_id)
      AND NOT EXISTS (SELECT 1 FROM public.story_publish_attempt_diagnostics_v1 f
        JOIN public.story_publish_alert_outbox_v1 a ON a.trace_id=f.trace_id
        WHERE f.episode_id=d.episode_id AND f.due_at=d.due_at AND f.first_attempt_at=d.first_attempt_at
          AND (a.resolved_at IS NULL OR a.resolved_at>=now()-interval '30 days' OR a.delivery_state<>'sent'))
    ORDER BY d.recorded_at,d.trace_id LIMIT p_limit FOR UPDATE OF d SKIP LOCKED
  )
  DELETE FROM public.story_publish_attempt_diagnostics_v1 d USING candidates c WHERE d.trace_id=c.trace_id;
  GET DIAGNOSTICS v_attempts=ROW_COUNT;
  WITH candidates AS (
    SELECT incident_id FROM public.story_publish_watchdog_incidents_v1
    WHERE resolved_at<now()-interval '30 days' ORDER BY resolved_at LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.story_publish_watchdog_incidents_v1 i USING candidates c WHERE i.incident_id=c.incident_id;
  GET DIAGNOSTICS v_incidents=ROW_COUNT;
  RETURN jsonb_build_object('resolved_alerts_removed',v_alerts,'attempts_removed',v_attempts,'resolved_incidents_removed',v_incidents);
END;
$$;
REVOKE ALL ON FUNCTION public.cleanup_story_publish_diagnostics_v1(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_story_publish_diagnostics_v1(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.run_story_publish_watchdog_v1()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp
AS $$
DECLARE
  v_now timestamptz:=clock_timestamp(); v_jobid bigint; v_jobs integer; v_last_status text;
  v_last_start timestamptz; v_last_end timestamptz; v_last_success timestamptz;
  v_installed timestamptz; v_cleanup timestamptz; v_code text; v_health text:='healthy';
  v_evidence jsonb; v_errors jsonb:='{}'::jsonb; v_resolved integer:=0; v_delivered integer:=0; v_reconciled integer:=0;
  v_log_runs text; v_cleanup_result jsonb;
BEGIN
  IF NOT pg_try_advisory_xact_lock(763140292) THEN RETURN jsonb_build_object('status','busy'); END IF;
  SELECT installed_at,last_cleanup_at INTO STRICT v_installed,v_cleanup FROM public.story_publish_watchdog_state_v1 WHERE id=1;
  SELECT count(*),min(jobid) INTO v_jobs,v_jobid FROM cron.job
    WHERE active AND jobname='shadow-story-scheduled-episode-release'
      AND command ILIKE '%publish_due_shadow_story_episodes%' AND schedule='* * * * *';
  v_log_runs:=current_setting('cron.log_run',true);
  IF v_jobs<>1 THEN
    v_code:='PUBLISH_CRON_CONFIG_MISSING'; v_health:='unhealthy';
  ELSIF (SELECT count(*) FROM cron.job WHERE active AND command ILIKE '%publish_due_shadow_story_episodes%')<>1 THEN
    v_code:='PUBLISH_CRON_DUPLICATE'; v_health:='unhealthy';
  ELSIF v_log_runs IN ('off','false','0') THEN
    v_code:='PUBLISH_CRON_HISTORY_DISABLED'; v_health:='unknown';
  ELSE
    WITH recent AS MATERIALIZED (
  SELECT status,start_time,end_time,runid
  FROM cron.job_run_details
  WHERE jobid=v_jobid
    AND start_time>=v_now-interval '15 minutes'
)
SELECT latest.status,latest.start_time,latest.end_time,success.last_success
INTO v_last_status,v_last_start,v_last_end,v_last_success
FROM (
  SELECT max(end_time) FILTER (WHERE status='succeeded') AS last_success
  FROM recent
) success
LEFT JOIN (
  SELECT status,start_time,end_time
  FROM recent
  ORDER BY start_time DESC,runid DESC
  LIMIT 1
) latest ON true;
    IF v_last_success IS NULL OR v_last_success<v_now-interval '5 minutes' THEN
      IF v_now-v_installed<interval '5 minutes' THEN v_health:='initializing';
      ELSE v_health:='unhealthy'; v_code:=CASE WHEN v_last_status='failed' THEN 'PUBLISH_CRON_FAILED' ELSE 'PUBLISH_CRON_NO_RECENT_SUCCESS' END;
      END IF;
    END IF;
  END IF;
  v_evidence:=jsonb_build_object('jobid',v_jobid,'matching_jobs',v_jobs,'last_status',v_last_status,
    'last_started_at',v_last_start,'last_finished_at',v_last_end,'last_success_at',v_last_success,
    'threshold_minutes',5,'log_run',v_log_runs,'checked_at',v_now);
  IF v_code IS NOT NULL THEN
    UPDATE public.story_publish_watchdog_incidents_v1 SET last_seen_at=v_now,error_code=v_code,
      check_count=check_count+1,evidence=v_evidence WHERE resolved_at IS NULL;
    IF NOT FOUND THEN
      INSERT INTO public.story_publish_watchdog_incidents_v1(error_code,first_error_code,evidence)
      VALUES(v_code,v_code,v_evidence);
    END IF;
  ELSIF v_health='healthy' THEN
    UPDATE public.story_publish_watchdog_incidents_v1 SET resolved_at=v_now,last_seen_at=v_now
    WHERE resolved_at IS NULL;
  END IF;
  BEGIN v_reconciled:=public.reconcile_story_publish_alerts_v1(50);
  EXCEPTION WHEN OTHERS THEN v_errors:=v_errors||jsonb_build_object('reconcile',SQLSTATE); END;
  BEGIN v_delivered:=public.deliver_pending_story_publish_alerts_v1(50);
  EXCEPTION WHEN OTHERS THEN v_errors:=v_errors||jsonb_build_object('delivery',SQLSTATE); END;
  BEGIN v_resolved:=public.resolve_story_publish_alerts_v1(50);
  EXCEPTION WHEN OTHERS THEN v_errors:=v_errors||jsonb_build_object('resolution',SQLSTATE); END;
  IF v_cleanup IS NULL OR v_cleanup<v_now-interval '1 day' THEN
    BEGIN v_cleanup_result:=public.cleanup_story_publish_diagnostics_v1(250); v_cleanup:=v_now;
    EXCEPTION WHEN OTHERS THEN v_errors:=v_errors||jsonb_build_object('cleanup',SQLSTATE); END;
  END IF;
  UPDATE public.story_publish_watchdog_state_v1 SET checked_at=v_now,health=v_health,evidence=v_evidence,
    maintenance_errors=v_errors,last_cleanup_at=v_cleanup WHERE id=1;
  RETURN jsonb_build_object('health',v_health,'error_code',v_code,'resolved',v_resolved,'delivered',v_delivered,
    'reconciled',v_reconciled,'cleanup',v_cleanup_result,'maintenance_errors',v_errors);
END;
$$;
REVOKE ALL ON FUNCTION public.run_story_publish_watchdog_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.run_story_publish_watchdog_v1() TO service_role;

SELECT cron.schedule('shadow-story-publish-watchdog-v1','*/5 * * * *','select public.run_story_publish_watchdog_v1()');
COMMIT;
