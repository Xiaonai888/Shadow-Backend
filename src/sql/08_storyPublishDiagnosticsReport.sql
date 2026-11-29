BEGIN;

CREATE OR REPLACE FUNCTION public.get_story_publish_diagnostics_report_v1(
  p_from date, p_to date, p_outcome text DEFAULT NULL, p_page integer DEFAULT 1
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Phnom_Penh')::date;
  v_from timestamptz;
  v_to timestamptz;
  v_rows jsonb;
  v_more boolean;
  v_watchdog jsonb;
  v_incident jsonb;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from>p_to OR p_to>v_today OR p_to-p_from>30
    OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 100
    OR (p_outcome IS NOT NULL AND p_outcome NOT IN ('retrying','failed','recovered')) THEN
    RAISE EXCEPTION 'Invalid diagnostics filters' USING ERRCODE='22023';
  END IF;
  v_from:=p_from::timestamp AT TIME ZONE 'Asia/Phnom_Penh';
  v_to:=(p_to+1)::timestamp AT TIME ZONE 'Asia/Phnom_Penh';
  WITH page_rows AS (
    SELECT d.trace_id,d.story_id,d.episode_id,d.story_title,d.episode_title,d.episode_number,
      d.author_username,d.story_type,d.due_at,d.attempt_number,d.attempted_at,d.recorded_at,
      d.outcome,d.failed_stage,d.error_code,d.sqlstate,a.alert_id,a.delivery_state,a.resolved_at
    FROM public.story_publish_attempt_diagnostics_v1 d
    LEFT JOIN public.story_publish_alert_outbox_v1 a ON a.trace_id=d.trace_id
    WHERE d.recorded_at>=v_from AND d.recorded_at<v_to
      AND (p_outcome IS NULL OR d.outcome=p_outcome)
    ORDER BY d.recorded_at DESC,d.trace_id DESC OFFSET (p_page-1)*10 LIMIT 11
  ), visible AS (
    SELECT * FROM page_rows ORDER BY recorded_at DESC,trace_id DESC LIMIT 10
  )
  SELECT COALESCE((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.recorded_at DESC,v.trace_id DESC) FROM visible v),'[]'::jsonb),
    (SELECT count(*)>10 FROM page_rows) INTO v_rows,v_more;
  SELECT to_jsonb(s)||jsonb_build_object('heartbeat_stale',s.checked_at IS NULL OR s.checked_at<now()-interval '10 minutes')
    INTO v_watchdog FROM public.story_publish_watchdog_state_v1 s WHERE s.id=1;
  SELECT to_jsonb(i) INTO v_incident FROM public.story_publish_watchdog_incidents_v1 i
    WHERE i.resolved_at IS NULL ORDER BY i.opened_at DESC LIMIT 1;
  RETURN jsonb_build_object('timezone','Asia/Phnom_Penh','from',p_from,'to',p_to,'page',p_page,
    'page_size',10,'has_more',v_more AND p_page<100,'attempts',v_rows,
    'watchdog',v_watchdog,'open_incident',v_incident,'generated_at',now());
END;
$$;

CREATE OR REPLACE FUNCTION public.get_story_publish_diagnostics_detail_v1(p_trace_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp
AS $$
DECLARE v_selected public.story_publish_attempt_diagnostics_v1%ROWTYPE; v_attempts jsonb; v_alerts jsonb;
BEGIN
  IF p_trace_id IS NULL THEN RAISE EXCEPTION 'Trace ID required' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_selected FROM public.story_publish_attempt_diagnostics_v1 WHERE trace_id=p_trace_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.attempt_number),'[]'::jsonb)
    INTO v_attempts FROM public.story_publish_attempt_diagnostics_v1 d
    WHERE d.episode_id=v_selected.episode_id AND d.due_at=v_selected.due_at
      AND d.first_attempt_at=v_selected.first_attempt_at;
  SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.created_at),'[]'::jsonb)
    INTO v_alerts FROM public.story_publish_alert_outbox_v1 a
    JOIN public.story_publish_attempt_diagnostics_v1 d ON d.trace_id=a.trace_id
    WHERE d.episode_id=v_selected.episode_id AND d.due_at=v_selected.due_at
      AND d.first_attempt_at=v_selected.first_attempt_at;
  RETURN jsonb_build_object('report_type','schedule_publish_diagnostics','schema_version',1,
    'timezone','Asia/Phnom_Penh','verification_scope','database_eligibility_only',
    'publish_method','schedule','generated_at',now(),'selected_attempt',to_jsonb(v_selected),
    'attempts',v_attempts,'alerts',v_alerts);
END;
$$;

REVOKE ALL ON FUNCTION public.get_story_publish_diagnostics_report_v1(date,date,text,integer) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.get_story_publish_diagnostics_detail_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_story_publish_diagnostics_report_v1(date,date,text,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_story_publish_diagnostics_detail_v1(uuid) TO service_role;
COMMIT;
