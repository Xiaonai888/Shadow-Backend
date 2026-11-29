BEGIN;
SELECT pg_advisory_xact_lock(763140291);

CREATE TABLE IF NOT EXISTS public.story_publish_watchdog_receipts_v1 (
  incident_id uuid NOT NULL REFERENCES public.story_publish_watchdog_incidents_v1(incident_id) ON DELETE CASCADE,
  admin_id text NOT NULL,
  read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (admin_id, incident_id)
);
ALTER TABLE public.story_publish_watchdog_receipts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.story_publish_watchdog_receipts_v1 FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS story_publish_watchdog_inbox_v1_idx ON public.story_publish_watchdog_incidents_v1(opened_at DESC,incident_id DESC);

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
      d.story_id,d.story_title,d.story_type,d.author_id,d.author_username,d.episode_id,d.episode_title,d.episode_number,
      d.due_at,d.first_attempt_at,d.attempted_at,d.attempt_number,d.failed_stage,d.error_code,d.sqlstate,d.error_message,d.source_function,
      d.expected,d.observed,d.persisted_after_transaction,
      GREATEST(0,EXTRACT(EPOCH FROM (d.attempted_at-d.first_attempt_at)))::bigint AS recovery_seconds
    FROM public.story_publish_alert_outbox_v1 a
    JOIN public.story_publish_attempt_diagnostics_v1 d ON d.trace_id=a.trace_id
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

CREATE OR REPLACE FUNCTION public.mark_story_publish_admin_message_read_v1(p_admin_id text,p_alert_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp
AS $$
DECLARE v_episode boolean; v_watchdog boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE id::text=p_admin_id AND lower(trim(role::text))='owner' AND lower(trim(COALESCE(status::text,'active')))='active') THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501';
  END IF;
  SELECT EXISTS(SELECT 1 FROM public.story_publish_alert_outbox_v1 WHERE alert_id=p_alert_id AND delivery_state='sent'),
    EXISTS(SELECT 1 FROM public.story_publish_watchdog_incidents_v1 WHERE incident_id=p_alert_id) INTO v_episode,v_watchdog;
  IF v_episode AND v_watchdog THEN RAISE EXCEPTION 'Ambiguous alert identifier' USING ERRCODE='22023'; END IF;
  IF v_episode THEN
    INSERT INTO public.story_publish_alert_receipts_v1(admin_id,alert_id) VALUES(p_admin_id,p_alert_id) ON CONFLICT(admin_id,alert_id) DO NOTHING;
  ELSIF v_watchdog THEN
    INSERT INTO public.story_publish_watchdog_receipts_v1(admin_id,incident_id) VALUES(p_admin_id,p_alert_id) ON CONFLICT(admin_id,incident_id) DO NOTHING;
  ELSE RETURN false;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_story_publish_admin_message_read_v1(text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mark_story_publish_admin_message_read_v1(text,uuid) TO service_role;
COMMIT;
