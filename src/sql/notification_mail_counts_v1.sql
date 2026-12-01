BEGIN;

CREATE OR REPLACE FUNCTION public.shadow_notification_counts_v1(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
  SELECT jsonb_build_object(
    'all', count(*),
    'unread', count(*) FILTER (WHERE n.is_read = false),
    'community', count(*) FILTER (WHERE n.is_read = false AND n.type = 'community'),
    'updates', count(*) FILTER (WHERE n.is_read = false AND n.type = 'announcements'
      AND n.reference_id LIKE 'episode-update:%'),
    'announcements', count(*) FILTER (WHERE n.is_read = false AND n.type = 'announcements'
      AND (n.reference_id IS NULL OR n.reference_id NOT LIKE 'episode-update:%'))
  )
  FROM public.notifications n
  WHERE n.user_id = p_user_id AND n.deleted_at IS NULL;
$fn$;

CREATE OR REPLACE FUNCTION public.shadow_reader_mail_counts_v1(
  p_user_id uuid,
  p_general_cutoff timestamptz,
  p_reminder_cutoff timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
  SELECT jsonb_build_object(
    'all', count(*),
    'unread', count(*) FILTER (WHERE m.is_read = false),
    'rewards', count(*) FILTER (WHERE m.mail_type = 'reward'),
    'admin', count(*) FILTER (WHERE m.mail_type = 'admin'),
    'system', count(*) FILTER (WHERE m.mail_type = 'system' OR m.sender_type = 'system')
  )
  FROM public.reader_mails m
  WHERE m.user_id = p_user_id
    AND m.deleted_at IS NULL
    AND m.created_at >= p_general_cutoff
    AND (m.reference_id IS NULL
      OR m.reference_id NOT ILIKE 'daily_checkin_reminder_%'
      OR m.created_at >= p_reminder_cutoff);
$fn$;

REVOKE ALL ON FUNCTION public.shadow_notification_counts_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_notification_counts_v1(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.shadow_reader_mail_counts_v1(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_reader_mail_counts_v1(uuid, timestamptz, timestamptz) TO service_role;

COMMIT;
