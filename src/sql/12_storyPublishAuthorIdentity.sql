BEGIN;
SELECT pg_advisory_xact_lock(763140291);

CREATE OR REPLACE FUNCTION public.get_story_publish_admin_messages_v1(p_admin_id text,p_page integer DEFAULT 1,p_unread_only boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp
AS $$
DECLARE v_rows jsonb; v_more boolean; v_unread bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE id::text=p_admin_id AND lower(trim(role::text))='owner' AND lower(trim(COALESCE(status::text,'active')))='active') THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501';
  END IF;
  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 100 OR p_unread_only IS NULL THEN
    RAISE EXCEPTION 'Invalid inbox filters' USING ERRCODE='22023';
  END IF;
  SELECT (SELECT count(*) FROM public.story_publish_alert_outbox_v1 a
    WHERE a.delivery_state='sent' AND NOT EXISTS(SELECT 1 FROM public.story_publish_alert_receipts_v1 r WHERE r.admin_id=p_admin_id AND r.alert_id=a.alert_id))
    + (SELECT count(*) FROM public.story_publish_watchdog_incidents_v1 i
    WHERE NOT EXISTS(SELECT 1 FROM public.story_publish_watchdog_receipts_v1 r WHERE r.admin_id=p_admin_id AND r.incident_id=i.incident_id)) INTO v_unread;
  WITH episode_rows AS (
    SELECT a.alert_id,a.trace_id,a.created_at,a.delivered_at,r.read_at,a.resolved_at,
      d.story_id,d.story_title,d.story_type,d.author_id,d.author_username,ap.page_name AS author_name,d.episode_id,d.episode_title,d.episode_number,
      d.due_at,d.first_attempt_at,d.attempted_at,d.attempt_number,d.failed_stage,d.error_code,d.sqlstate,d.error_message,d.source_function,
      d.expected,d.observed,d.persisted_after_transaction,
      GREATEST(0,EXTRACT(EPOCH FROM (d.attempted_at-d.first_attempt_at)))::bigint AS recovery_seconds
    FROM public.story_publish_alert_outbox_v1 a
    JOIN public.story_publish_attempt_diagnostics_v1 d ON d.trace_id=a.trace_id
    LEFT JOIN public.author_pages ap ON ap.id=d.author_id
    LEFT JOIN public.story_publish_alert_receipts_v1 r ON r.admin_id=p_admin_id AND r.alert_id=a.alert_id
    WHERE a.delivery_state='sent' AND (NOT p_unread_only OR r.read_at IS NULL)
    ORDER BY a.created_at DESC,a.alert_id DESC LIMIT p_page*10+1
  ), watchdog_rows AS (
    SELECT i.incident_id AS alert_id,i.opened_at AS created_at,r.read_at,i.resolved_at,
      i.last_seen_at,i.error_code,i.first_error_code,i.check_count,i.evidence
    FROM public.story_publish_watchdog_incidents_v1 i
    LEFT JOIN public.story_publish_watchdog_receipts_v1 r ON r.admin_id=p_admin_id AND r.incident_id=i.incident_id
    WHERE NOT p_unread_only OR r.read_at IS NULL
    ORDER BY i.opened_at DESC,i.incident_id DESC LIMIT p_page*10+1
  ), combined AS (
    SELECT e.alert_id,e.created_at,to_jsonb(e)||jsonb_build_object('type','publish_recovery_failed','title','Schedule Publish Failed','is_read',e.read_at IS NOT NULL) AS message FROM episode_rows e
    UNION ALL
    SELECT w.alert_id,w.created_at,to_jsonb(w)||jsonb_build_object('type','publish_watchdog_incident','title','Schedule Publish Watchdog Alert','is_read',w.read_at IS NOT NULL,'source_function','run_story_publish_watchdog_v1()') FROM watchdog_rows w
  ), page_rows AS (
    SELECT * FROM combined ORDER BY created_at DESC,alert_id DESC OFFSET (p_page-1)*10 LIMIT 11
  ), visible AS (
    SELECT * FROM page_rows ORDER BY created_at DESC,alert_id DESC LIMIT 10
  )
  SELECT COALESCE((SELECT jsonb_agg(message ORDER BY created_at DESC,alert_id DESC) FROM visible),'[]'::jsonb),
    (SELECT count(*)>10 FROM page_rows) INTO v_rows,v_more;
  RETURN jsonb_build_object('messages',v_rows,'unread_count',v_unread,'page',p_page,'page_size',10,'has_more',v_more AND p_page<100,'timezone','Asia/Phnom_Penh');
END;
$$;
REVOKE ALL ON FUNCTION public.get_story_publish_admin_messages_v1(text,integer,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_story_publish_admin_messages_v1(text,integer,boolean) TO service_role;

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
      d.author_id,d.author_username,ap.page_name AS author_name,d.story_type,d.due_at,d.attempt_number,d.attempted_at,d.recorded_at,
      d.outcome,d.failed_stage,d.error_code,d.sqlstate,a.alert_id,a.delivery_state,a.resolved_at
    FROM public.story_publish_attempt_diagnostics_v1 d
    LEFT JOIN public.story_publish_alert_outbox_v1 a ON a.trace_id=d.trace_id
    LEFT JOIN public.author_pages ap ON ap.id=d.author_id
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
  SELECT COALESCE(jsonb_agg(to_jsonb(d)||jsonb_build_object('author_name',ap.page_name) ORDER BY d.attempt_number),'[]'::jsonb)
    INTO v_attempts FROM public.story_publish_attempt_diagnostics_v1 d
    LEFT JOIN public.author_pages ap ON ap.id=d.author_id
    WHERE d.episode_id=v_selected.episode_id AND d.due_at=v_selected.due_at
      AND d.first_attempt_at=v_selected.first_attempt_at;
  SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.created_at),'[]'::jsonb)
    INTO v_alerts FROM public.story_publish_alert_outbox_v1 a
    JOIN public.story_publish_attempt_diagnostics_v1 d ON d.trace_id=a.trace_id
    WHERE d.episode_id=v_selected.episode_id AND d.due_at=v_selected.due_at
      AND d.first_attempt_at=v_selected.first_attempt_at;
  RETURN jsonb_build_object('report_type','schedule_publish_diagnostics','schema_version',1,
    'timezone','Asia/Phnom_Penh','verification_scope','database_eligibility_only',
    'publish_method','schedule','generated_at',now(),'selected_attempt',to_jsonb(v_selected)||jsonb_build_object('author_name',(SELECT ap.page_name FROM public.author_pages ap WHERE ap.id=v_selected.author_id)),
    'attempts',v_attempts,'alerts',v_alerts);
END;
$$;

REVOKE ALL ON FUNCTION public.get_story_publish_diagnostics_report_v1(date,date,text,integer) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.get_story_publish_diagnostics_detail_v1(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_story_publish_diagnostics_report_v1(date,date,text,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_story_publish_diagnostics_detail_v1(uuid) TO service_role;
COMMIT;
