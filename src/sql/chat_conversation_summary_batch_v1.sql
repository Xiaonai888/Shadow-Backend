BEGIN;

CREATE OR REPLACE FUNCTION public.shadow_chat_conversation_summary_batch_v1(
  p_user_id uuid,
  p_participant_ids uuid[]
)
RETURNS TABLE (
  participant_id uuid,
  conversation_id uuid,
  latest_message jsonb,
  unread_count bigint,
  member_count bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
  WITH eligible AS (
    SELECT p.id AS participant_id, c.id AS conversation_id,
      greatest(p.cleared_at, c.cleared_for_all_at) AS visibility_cutoff,
      greatest(p.last_read_at, p.cleared_at, c.cleared_for_all_at) AS read_cutoff,
      c.is_group
    FROM public.chat_participants p
    JOIN public.chat_conversations c ON c.id = p.conversation_id
    WHERE p.user_id = p_user_id
      AND p.deleted_at IS NULL
      AND p.id = ANY(p_participant_ids)
      AND cardinality(p_participant_ids) BETWEEN 1 AND 50
  )
  SELECT e.participant_id, e.conversation_id,
    CASE WHEN m.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', m.id, 'conversation_id', m.conversation_id,
      'sender_user_id', m.sender_user_id, 'message_type', m.message_type,
      'body', CASE WHEN m.deleted_at IS NOT NULL THEN '' ELSE coalesce(m.body, '') END,
      'is_request_message', m.is_request_message,
      'reply_to_message_id', m.reply_to_message_id,
      'forwarded_from_message_id', m.forwarded_from_message_id,
      'forwarded_from_user_id', m.forwarded_from_user_id,
      'attachment_url', CASE WHEN m.deleted_at IS NULL THEN m.attachment_url END,
      'attachment_name', CASE WHEN m.deleted_at IS NULL THEN m.attachment_name END,
      'attachment_mime', CASE WHEN m.deleted_at IS NULL THEN m.attachment_mime END,
      'attachment_size', CASE WHEN m.deleted_at IS NULL THEN m.attachment_size END,
      'attachment_kind', CASE WHEN m.deleted_at IS NULL THEN m.attachment_kind END,
      'edited_at', m.edited_at, 'deleted_at', m.deleted_at,
      'created_at', m.created_at, 'is_deleted', m.deleted_at IS NOT NULL
    ) END,
    (SELECT count(*) FROM public.chat_messages u
      WHERE u.conversation_id = e.conversation_id
        AND u.sender_user_id <> p_user_id
        AND u.deleted_at IS NULL
        AND (e.read_cutoff IS NULL OR u.created_at > e.read_cutoff)),
    CASE WHEN e.is_group IS TRUE THEN
      (SELECT count(*) FROM public.chat_participants g WHERE g.conversation_id = e.conversation_id)
      ELSE 2::bigint END
  FROM eligible e
  LEFT JOIN LATERAL (
    SELECT m.id, m.conversation_id, m.sender_user_id, m.message_type, m.body,
      m.is_request_message, m.reply_to_message_id, m.forwarded_from_message_id,
      m.forwarded_from_user_id, m.attachment_url, m.attachment_name,
      m.attachment_mime, m.attachment_size, m.attachment_kind,
      m.edited_at, m.deleted_at, m.created_at
    FROM public.chat_messages m
    WHERE m.conversation_id = e.conversation_id
      AND (e.visibility_cutoff IS NULL OR m.created_at > e.visibility_cutoff)
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) m ON true;
$fn$;

REVOKE ALL ON FUNCTION public.shadow_chat_conversation_summary_batch_v1(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_chat_conversation_summary_batch_v1(uuid, uuid[]) TO service_role;

COMMIT;
