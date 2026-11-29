BEGIN;
SELECT pg_advisory_xact_lock(763140291);

CREATE TABLE IF NOT EXISTS public.story_publish_alert_receipts_v1 (
  alert_id uuid NOT NULL REFERENCES public.story_publish_alert_outbox_v1(alert_id) ON DELETE CASCADE,
  admin_id text NOT NULL,
  read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (admin_id, alert_id)
);
ALTER TABLE public.story_publish_alert_receipts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.story_publish_alert_receipts_v1 FROM PUBLIC, anon, authenticated;

CREATE INDEX IF NOT EXISTS story_publish_alert_outbox_inbox_idx
ON public.story_publish_alert_outbox_v1(created_at DESC,alert_id DESC)
WHERE delivery_state='sent';

CREATE OR REPLACE FUNCTION public.make_story_publish_alert_available_v1()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=public,pg_temp
AS $$
BEGIN
  UPDATE public.story_publish_alert_outbox_v1
  SET delivery_state='sent',delivery_attempts=delivery_attempts+1,
      delivered_at=clock_timestamp(),last_delivery_error=NULL
  WHERE alert_id=NEW.alert_id AND delivery_state='pending';
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'PUBLISH_ALERT_INBOX_DELIVERY_FAILED alert=% sqlstate=%',NEW.alert_id,SQLSTATE;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.make_story_publish_alert_available_v1() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS shadow_publish_alert_inbox_v1 ON public.story_publish_alert_outbox_v1;
CREATE TRIGGER shadow_publish_alert_inbox_v1
AFTER INSERT ON public.story_publish_alert_outbox_v1
FOR EACH ROW EXECUTE FUNCTION public.make_story_publish_alert_available_v1();

CREATE OR REPLACE FUNCTION public.deliver_pending_story_publish_alerts_v1(p_limit integer DEFAULT 50)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=public,pg_temp
AS $$
DECLARE v_count integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid alert delivery limit' USING ERRCODE='22023';
  END IF;
  WITH selected AS (
    SELECT alert_id FROM public.story_publish_alert_outbox_v1
    WHERE delivery_state='pending'
    ORDER BY created_at,alert_id LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  UPDATE public.story_publish_alert_outbox_v1 a
  SET delivery_state='sent',delivery_attempts=a.delivery_attempts+1,
      delivered_at=clock_timestamp(),last_delivery_error=NULL
  FROM selected s WHERE a.alert_id=s.alert_id AND a.delivery_state='pending';
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.deliver_pending_story_publish_alerts_v1(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.deliver_pending_story_publish_alerts_v1(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.get_story_publish_admin_messages_v1(p_admin_id text,p_page integer DEFAULT 1,p_unread_only boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=public,pg_temp
AS $$
DECLARE v_rows jsonb; v_more boolean; v_unread bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE id::text=p_admin_id AND lower(trim(role::text))='owner' AND lower(trim(COALESCE(status::text,'active')))='active') THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501';
  END IF;
  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 100 OR p_unread_only IS NULL THEN
    RAISE EXCEPTION 'Invalid inbox filters' USING ERRCODE='22023';
  END IF;
  SELECT count(*) INTO v_unread FROM public.story_publish_alert_outbox_v1 a
  WHERE a.delivery_state='sent' AND NOT EXISTS (
    SELECT 1 FROM public.story_publish_alert_receipts_v1 r WHERE r.admin_id=p_admin_id AND r.alert_id=a.alert_id
  );
  WITH candidates AS (
    SELECT a.alert_id,a.trace_id,a.created_at,a.delivered_at,r.read_at,
      d.story_id,d.story_title,d.story_type,d.author_id,d.author_username,d.episode_id,d.episode_title,d.episode_number,
      d.due_at,d.first_attempt_at,d.attempted_at,d.attempt_number,d.failed_stage,d.error_code,d.sqlstate,d.error_message,d.source_function,
      d.expected,d.observed,d.persisted_after_transaction,
      GREATEST(0,EXTRACT(EPOCH FROM (d.attempted_at-d.first_attempt_at)))::bigint AS recovery_seconds
    FROM public.story_publish_alert_outbox_v1 a
    JOIN public.story_publish_attempt_diagnostics_v1 d ON d.trace_id=a.trace_id
    LEFT JOIN public.story_publish_alert_receipts_v1 r ON r.admin_id=p_admin_id AND r.alert_id=a.alert_id
    WHERE a.delivery_state='sent' AND (NOT p_unread_only OR r.read_at IS NULL)
    ORDER BY a.created_at DESC,a.alert_id DESC OFFSET (p_page-1)*10 LIMIT 11
  ), visible AS (SELECT * FROM candidates ORDER BY created_at DESC,alert_id DESC LIMIT 10)
  SELECT COALESCE((SELECT jsonb_agg(to_jsonb(v) || jsonb_build_object('type','publish_recovery_failed','title','Schedule Publish Failed','is_read',v.read_at IS NOT NULL) ORDER BY v.created_at DESC,v.alert_id DESC) FROM visible v),'[]'::jsonb),
    (SELECT count(*)>10 FROM candidates) INTO v_rows,v_more;
  RETURN jsonb_build_object('messages',v_rows,'unread_count',v_unread,'page',p_page,'page_size',10,'has_more',v_more AND p_page<100,'timezone','Asia/Phnom_Penh');
END;
$$;
REVOKE ALL ON FUNCTION public.get_story_publish_admin_messages_v1(text,integer,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_story_publish_admin_messages_v1(text,integer,boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.mark_story_publish_admin_message_read_v1(p_admin_id text,p_alert_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=public,pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE id::text=p_admin_id AND lower(trim(role::text))='owner' AND lower(trim(COALESCE(status::text,'active')))='active') THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.story_publish_alert_outbox_v1 WHERE alert_id=p_alert_id AND delivery_state='sent') THEN
    RETURN false;
  END IF;
  INSERT INTO public.story_publish_alert_receipts_v1(admin_id,alert_id) VALUES(p_admin_id,p_alert_id)
  ON CONFLICT(admin_id,alert_id) DO NOTHING;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_story_publish_admin_message_read_v1(text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_story_publish_admin_message_read_v1(text,uuid) TO service_role;

SELECT public.deliver_pending_story_publish_alerts_v1(100) AS existing_alerts_available;
COMMIT;
