BEGIN;

CREATE OR REPLACE FUNCTION public.shadow_reading_progress_list_v1(
  p_user_id uuid,
  p_limit integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
  WITH recent AS MATERIALIZED (
    SELECT p.id, p.story_id, p.episode_id, p.episode_number,
           p.total_episodes, p.reading_percent, p.last_read_at
    FROM public.reading_progress p
    WHERE p.user_id = p_user_id
    ORDER BY p.last_read_at DESC
    LIMIT LEAST(30, GREATEST(1, COALESCE(p_limit, 12)))
  )
  SELECT COALESCE(jsonb_agg(
    to_jsonb(p) || jsonb_build_object(
      'story', jsonb_build_object(
        'id', s.id, 'title', s.title, 'cover_url', s.cover_url,
        'landscape_thumbnail_url', s.landscape_thumbnail_url,
        'total_episodes', s.total_episodes, 'story_status', s.story_status,
        'story_type', s.story_type, 'is_adult', s.is_adult
      ),
      'episode', jsonb_build_object(
        'id', e.id, 'story_id', e.story_id, 'title', e.title,
        'episode_number', e.episode_number
      )
    ) ORDER BY p.last_read_at DESC
  ), '[]'::jsonb)
  FROM recent p
  JOIN public.stories s ON s.id = p.story_id
    AND s.status = 'published' AND s.deleted_at IS NULL
  JOIN public.episodes e ON e.id = p.episode_id
    AND e.story_id = p.story_id
    AND e.status = 'published' AND e.deleted_at IS NULL;
$fn$;

REVOKE ALL ON FUNCTION public.shadow_reading_progress_list_v1(uuid, integer)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_reading_progress_list_v1(uuid, integer)
TO service_role;

COMMIT;
