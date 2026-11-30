BEGIN;

CREATE OR REPLACE FUNCTION public.get_public_episode_access_context_v1(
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
  v_story jsonb;
  v_result jsonb;
BEGIN
  SELECT jsonb_build_object(
    'id', s.id,
    'user_id', s.user_id,
    'author_id', s.author_id,
    'story_type', s.story_type,
    'is_adult', s.is_adult,
    'is_shadow_exclusive', s.is_shadow_exclusive,
    'exclusive_status', s.exclusive_status
  ) INTO v_story
  FROM public.stories s
  WHERE s.id = p_story_id
    AND s.status = 'published'
    AND s.deleted_at IS NULL
    AND (
      NOT COALESCE(s.is_shadow_exclusive, false)
      OR COALESCE(s.exclusive_status, '') = 'approved'
    );

  IF v_story IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'STORY_NOT_FOUND');
  END IF;

  WITH active AS (
    SELECT e.id,
      row_number() OVER (
        ORDER BY e.episode_number ASC, e.created_at ASC, e.id ASC
      )::integer AS current_episode_number
    FROM public.episodes e
    WHERE e.story_id = p_story_id AND e.deleted_at IS NULL
  ), published AS (
    SELECT e.id, e.is_free_published,
      row_number() OVER (
        ORDER BY COALESCE(e.first_published_at, '-infinity'::timestamptz) ASC,
          e.episode_number ASC, e.created_at ASC, e.id ASC
      )::integer AS published_rank
    FROM public.episodes e
    WHERE e.story_id = p_story_id
      AND e.deleted_at IS NULL
      AND lower(trim(COALESCE(e.status, ''))) = 'published'
      AND (e.first_published_at IS NULL OR e.first_published_at <= now())
  ), target AS (
    SELECT e.id, e.story_id, e.episode_number, e.status,
      e.is_locked, e.is_free_published, e.is_adult,
      e.first_published_at, e.updated_at,
      p.published_rank, a.current_episode_number
    FROM published p
    JOIN public.episodes e ON e.id = p.id AND e.story_id = p_story_id
    LEFT JOIN active a ON a.id = p.id
    WHERE p.id = p_episode_id
  ), free_ids AS (
    SELECT p.id, p.published_rank
    FROM published p
    WHERE p.published_rank <= 5 OR COALESCE(p.is_free_published, false)
  )
  SELECT jsonb_build_object(
    'ok', true,
    'story', v_story,
    'episode', to_jsonb(t) - 'published_rank' - 'current_episode_number',
    'current_episode_number', COALESCE(t.current_episode_number, t.episode_number, 1),
    'published_rank', t.published_rank,
    'first_visible_episode_id', (
      SELECT p.id FROM published p ORDER BY p.published_rank ASC LIMIT 1
    ),
    'free_published_episode_ids', COALESCE((
      SELECT jsonb_agg(f.id ORDER BY f.published_rank ASC) FROM free_ids f
    ), '[]'::jsonb),
    'free_episode', EXISTS(SELECT 1 FROM free_ids f WHERE f.id = p_episode_id),
    'active_unlock', CASE
      WHEN EXISTS(SELECT 1 FROM free_ids f WHERE f.id = p_episode_id) THEN NULL
      WHEN p_user_id IS NULL THEN NULL
      ELSE (
        SELECT jsonb_build_object(
          'id', u.id,
          'access_type', u.access_type,
          'expires_at', u.expires_at,
          'unlock_status', u.unlock_status
        )
        FROM public.episode_unlocks u
        WHERE u.user_id = p_user_id
          AND u.episode_id = p_episode_id
          AND u.unlock_status = 'active'
          AND (u.expires_at IS NULL OR u.expires_at > now())
        LIMIT 1
      )
    END
  ) INTO v_result
  FROM target t;

  RETURN COALESCE(v_result, jsonb_build_object('ok', false, 'code', 'EPISODE_NOT_FOUND'));
END;
$fn$;

REVOKE ALL ON FUNCTION public.get_public_episode_access_context_v1(uuid, uuid, uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_episode_access_context_v1(uuid, uuid, uuid)
TO service_role;

COMMIT;
