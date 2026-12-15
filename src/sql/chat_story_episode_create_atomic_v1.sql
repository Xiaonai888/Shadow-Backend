BEGIN;

-- Called only by the trusted backend after Chat Story content validation.
-- No shared index, trigger, or table changes.
CREATE OR REPLACE FUNCTION public.chat_story_episode_create_atomic_v1(
  p_story_id uuid,
  p_user_id uuid,
  p_client_episode_id uuid,
  p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_story public.stories%ROWTYPE;
  v_prior public.episodes%ROWTYPE;
  v_episode public.episodes%ROWTYPE;
  v_input public.episodes%ROWTYPE;
  v_number integer;
  v_total integer;
BEGIN
  -- Serializes calls for the SAME Chat Story, including concurrent retries.
  SELECT * INTO v_story FROM public.stories
  WHERE id = p_story_id AND user_id = p_user_id
    AND story_type = 'chat_story' AND deleted_at IS NULL
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'CHAT_STORY_NOT_FOUND');
  END IF;

  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'CHAT_EP_INVALID_PAYLOAD');
  END IF;
  SELECT * INTO v_input FROM jsonb_populate_record(NULL::public.episodes, p_payload);
  IF coalesce(btrim(v_input.title), '') = '' OR v_input.content IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'CHAT_EP_INVALID_PAYLOAD');
  END IF;

  IF p_client_episode_id IS NOT NULL THEN
    SELECT * INTO v_prior FROM public.episodes WHERE id = p_client_episode_id;
    IF FOUND THEN
      IF v_prior.story_id IS DISTINCT FROM p_story_id OR v_prior.user_id IS DISTINCT FROM p_user_id THEN
        RETURN jsonb_build_object('ok', false, 'code', 'EPISODE_CREATE_ID_REUSED');
      END IF;
      IF v_prior.deleted_at IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'code', 'EPISODE_CREATE_ID_DELETED');
      END IF;
      IF coalesce(v_prior.status, '') NOT IN ('ready','draft') OR v_prior.published_at IS NOT NULL
        OR v_prior.title IS DISTINCT FROM v_input.title OR v_prior.content IS DISTINCT FROM v_input.content THEN
        RETURN jsonb_build_object('ok', false, 'code', 'EPISODE_CREATE_ID_REUSED');
      END IF;
      RETURN jsonb_build_object('ok', true, 'replayed', true, 'episode', to_jsonb(v_prior));
    END IF;
  END IF;

  -- Include soft-deleted rows; hard-deleted historical numbers are not recoverable here.
  SELECT coalesce(max(episode_number), 0) + 1 INTO v_number
  FROM public.episodes WHERE story_id = p_story_id;

  INSERT INTO public.episodes (
    id, story_id, author_id, user_id, episode_number, cover_url, is_adult,
    unlock_methods, title, content, status, published_at, is_locked,
    character_count, word_count, page_count, updated_at
  ) VALUES (
    coalesce(p_client_episode_id, gen_random_uuid()), v_story.id, v_story.author_id,
    p_user_id, v_number, NULL, false, v_input.unlock_methods,
    v_input.title, v_input.content, 'ready', NULL, coalesce(v_input.is_locked, true),
    v_input.character_count, v_input.word_count, 0, clock_timestamp()
  ) RETURNING * INTO v_episode;

  SELECT count(*)::integer INTO v_total FROM public.episodes
  WHERE story_id = p_story_id AND deleted_at IS NULL;
  UPDATE public.stories SET total_episodes = v_total, updated_at = clock_timestamp()
  WHERE id = p_story_id AND user_id = p_user_id;

  RETURN jsonb_build_object('ok', true, 'replayed', false, 'episode', to_jsonb(v_episode));
EXCEPTION WHEN unique_violation THEN
  -- The transaction block rolls back; do not guess a different ID or overwrite a row.
  RETURN jsonb_build_object('ok', false, 'code', 'CHAT_EP_CREATE_CONFLICT');
END;
$$;

REVOKE ALL ON FUNCTION public.chat_story_episode_create_atomic_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_story_episode_create_atomic_v1(uuid, uuid, uuid, jsonb) TO service_role;
COMMIT;
