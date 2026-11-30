BEGIN;

ALTER TABLE public.episodes
  ADD COLUMN IF NOT EXISTS shared_content_version uuid;

CREATE OR REPLACE FUNCTION public.shadow_bump_episode_shared_content_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $fn$
BEGIN
  NEW.shared_content_version := gen_random_uuid();
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS shadow_episode_shared_content_version ON public.episodes;
CREATE TRIGGER shadow_episode_shared_content_version
BEFORE INSERT OR UPDATE OF content, author_note, shared_content_version
ON public.episodes
FOR EACH ROW
EXECUTE FUNCTION public.shadow_bump_episode_shared_content_version();

CREATE OR REPLACE FUNCTION public.get_public_episode_read_metadata_v1(
  p_user_id uuid,
  p_story_id uuid,
  p_episode_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_access jsonb;
  v_story jsonb;
  v_episode jsonb;
  v_author_page jsonb;
BEGIN
  v_access := public.get_public_episode_access_context_v1(p_user_id, p_story_id, p_episode_id);
  IF (v_access->>'ok') IS DISTINCT FROM 'true' THEN
    RETURN v_access;
  END IF;

  SELECT to_jsonb(s), to_jsonb(ap)
    INTO v_story, v_author_page
  FROM public.stories s
  LEFT JOIN public.author_pages ap ON ap.id = s.author_id
  WHERE s.id = p_story_id;

  SELECT jsonb_build_object(
    'id', e.id, 'story_id', e.story_id, 'title', e.title,
    'cover_url', e.cover_url, 'is_adult', e.is_adult,
    'is_locked', e.is_locked, 'is_free_published', e.is_free_published,
    'unlock_methods', e.unlock_methods, 'status', e.status,
    'episode_number', e.episode_number, 'page_count', e.page_count,
    'character_count', e.character_count, 'total_comments', e.total_comments,
    'first_published_at', e.first_published_at, 'published_at', e.published_at,
    'created_at', e.created_at, 'updated_at', e.updated_at,
    'youtube_video_id', e.youtube_video_id, 'youtube_title', e.youtube_title,
    'shared_content_version', COALESCE(e.shared_content_version::text, 'legacy')
  ) || CASE
    WHEN lower(trim(COALESCE(NULLIF(v_story->>'story_type', ''), 'novel'))) NOT IN ('novel', 'chat_story')
      AND (
        COALESCE((v_access->>'free_episode')::boolean, false)
        OR NOT COALESCE((v_access->'episode'->>'is_locked')::boolean, false)
        OR (jsonb_typeof(v_access->'active_unlock') = 'object') IS TRUE
      )
    THEN jsonb_build_object('content', e.content, 'author_note', e.author_note)
    ELSE '{}'::jsonb
  END INTO v_episode
  FROM public.episodes e
  WHERE e.id = p_episode_id AND e.story_id = p_story_id;

  IF v_story IS NULL OR v_episode IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'EPISODE_NOT_FOUND');
  END IF;

  RETURN v_access || jsonb_build_object(
    'story', v_story, 'author_page', v_author_page, 'episode', v_episode
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION public.get_public_episode_content_payload_v1(
  p_user_id uuid,
  p_story_id uuid,
  p_episode_id uuid,
  p_version text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_access jsonb;
  v_payload jsonb;
BEGIN
  v_access := public.get_public_episode_access_context_v1(p_user_id, p_story_id, p_episode_id);
  IF (v_access->>'ok') IS DISTINCT FROM 'true' THEN
    RETURN NULL;
  END IF;

  IF NOT (
    COALESCE((v_access->>'free_episode')::boolean, false)
    OR NOT COALESCE((v_access->'episode'->>'is_locked')::boolean, false)
    OR (jsonb_typeof(v_access->'active_unlock') = 'object') IS TRUE
  ) THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'story_id', e.story_id, 'episode_id', e.id,
    'version', COALESCE(e.shared_content_version::text, 'legacy'),
    'content', e.content, 'author_note', e.author_note
  ) INTO v_payload
  FROM public.episodes e
  WHERE e.id = p_episode_id AND e.story_id = p_story_id
    AND COALESCE(e.shared_content_version::text, 'legacy') = p_version;

  RETURN v_payload;
END;
$fn$;

REVOKE ALL ON FUNCTION public.shadow_bump_episode_shared_content_version() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_episode_read_metadata_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_episode_content_payload_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_episode_read_metadata_v1(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_public_episode_content_payload_v1(uuid, uuid, uuid, text) TO service_role;

COMMIT;
