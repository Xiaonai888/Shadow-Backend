-- New function, not a replacement of the old function. Backend switches to it later.
-- Keep the existing retention rule for all ordinary Mail and claimed gifts.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_reader_mail_counts_v2(p_user_id uuid,p_general_cutoff timestamptz,p_reminder_cutoff timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog AS $$
  SELECT jsonb_build_object(
    'all',count(*), 'unread',count(*) FILTER (WHERE m.is_read=false),
    'rewards',count(*) FILTER (WHERE m.mail_type='reward'),
    'admin',count(*) FILTER (WHERE m.mail_type='admin'),
    'system',count(*) FILTER (WHERE m.mail_type='system' OR m.sender_type='system'))
  FROM public.reader_mails m WHERE m.user_id=p_user_id AND m.deleted_at IS NULL
    AND ((m.reference_id='referral_welcome_gift_v1' AND m.claimed_at IS NULL)
      OR (m.created_at>=p_general_cutoff AND (m.reference_id IS NULL
        OR m.reference_id NOT ILIKE 'daily_checkin_reminder_%' OR m.created_at>=p_reminder_cutoff)));
$$;
REVOKE ALL ON FUNCTION public.shadow_reader_mail_counts_v2(uuid,timestamptz,timestamptz) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.shadow_reader_mail_counts_v2(uuid,timestamptz,timestamptz) TO service_role;
COMMIT;
