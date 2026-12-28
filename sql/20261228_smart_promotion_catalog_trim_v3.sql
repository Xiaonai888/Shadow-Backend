-- Batch 67. Replace only the existing read-only RPC definition.
-- Preserve price, ownership, eligibility, publication and page limits.
-- Install after sql/smart_promotion_catalog_bounded_v2.sql.
BEGIN;
CREATE OR REPLACE FUNCTION public.smart_promotion_catalog_v1(
  p_language text,
  p_after_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 250,
  p_story_id uuid DEFAULT NULL
)
RETURNS TABLE (
  story_id uuid,
  story_title text,
  description text,
  cover_url text,
  story_language text,
  main_genre text,
  tags jsonb,
  story_type text,
  story_status text,
  total_views bigint,
  created_at timestamptz,
  last_episode_published_at timestamptz,
  first_episode_id uuid,
  total_episodes integer,
  locked_episode_count integer,
  promotion_eligible boolean
)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
  WITH lang AS (
    SELECT lower(btrim(coalesce(p_language, ''))) AS code,
      CASE lower(btrim(coalesce(p_language, '')))
        WHEN 'km' THEN 'khmer'
        WHEN 'en' THEN 'english'
        WHEN 'zh' THEN 'chinese'
        WHEN 'ja' THEN 'japanese'
        WHEN 'ko' THEN 'korean'
        ELSE ''
      END AS label
  ), base AS (
    SELECT
      s.id AS story_id,
      s.title::text AS story_title,
      left(coalesce(s.description, '')::text, 500) AS description,
      s.cover_url::text AS cover_url,
      lang.code AS story_language,
      coalesce(s.main_genre, '')::text AS main_genre,
      CASE WHEN jsonb_typeof(to_jsonb(s.tags)) = 'array'
        THEN (SELECT coalesce(jsonb_agg(tag.value ORDER BY tag.ordinality), '[]'::jsonb)
              FROM jsonb_array_elements(to_jsonb(s.tags)) WITH ORDINALITY AS tag(value, ordinality)
              WHERE tag.ordinality <= 12)
        ELSE '[]'::jsonb
      END AS tags,
      coalesce(s.story_type::text, 'novel') AS story_type,
      coalesce(s.story_status::text, '') AS story_status,
      greatest(0, coalesce(s.total_views, 0))::bigint AS total_views,
      s.created_at::timestamptz AS created_at
    FROM public.stories AS s
    JOIN public.author_pages AS a ON a.id = s.author_id
    CROSS JOIN lang
    WHERE lang.label <> ''
      AND s.status = 'published'
      AND s.deleted_at IS NULL
      AND coalesce(s.total_episodes, 0) >= 10
      AND (s.admin_visibility_status IS NULL OR s.admin_visibility_status = 'active')
      AND coalesce(s.is_adult, false) = false
      AND coalesce(s.is_shadow_exclusive, false) = false
      AND a.status = 'active'
      AND (a.admin_status IS NULL OR a.admin_status = 'active')
      AND nullif(btrim(s.title::text), '') IS NOT NULL
      AND nullif(btrim(s.cover_url::text), '') IS NOT NULL
      AND lower(btrim(coalesce(s.story_language::text, ''))) IN (lang.code, lang.label)
      AND (p_story_id IS NULL OR s.id = p_story_id)
      AND (p_story_id IS NOT NULL OR p_after_id IS NULL OR s.id > p_after_id)
  )
  SELECT
    b.story_id, b.story_title, b.description, b.cover_url,
    b.story_language, b.main_genre, b.tags, b.story_type, b.story_status,
    b.total_views, b.created_at,
    t.last_episode_published_at, t.first_episode_id,
    t.total_episodes, t.locked_episode_count,
    true AS promotion_eligible
  FROM base AS b
  CROSS JOIN LATERAL (
    SELECT count(*)::integer AS total_episodes,
      count(*) FILTER (
        WHERE p.is_locked AND NOT p.is_free_published AND p.published_rank > 5
      )::integer AS locked_episode_count,
      (array_agg(p.episode_id) FILTER (WHERE p.published_rank = 1))[1] AS first_episode_id,
      max(p.published_at)::timestamptz AS last_episode_published_at
    FROM (
      SELECT e.id AS episode_id,
        coalesce(e.is_locked, false) AS is_locked,
        coalesce(e.is_free_published, false) AS is_free_published,
        coalesce(e.first_published_at, e.created_at) AS published_at,
        row_number() OVER (
          ORDER BY coalesce(e.first_published_at, to_timestamp(0)),
            e.episode_number, e.created_at, e.id
        ) AS published_rank
      FROM public.episodes AS e
      WHERE e.story_id = b.story_id
        AND e.status = 'published'
        AND e.deleted_at IS NULL
        AND (e.first_published_at IS NULL OR e.first_published_at <= now())
    ) AS p
  ) AS t
  WHERE t.locked_episode_count >= 5
  ORDER BY b.story_id ASC
  LIMIT greatest(1, least(250, coalesce(p_limit, 250)));
$function$;
REVOKE ALL ON FUNCTION public.smart_promotion_catalog_v1(text, uuid, integer, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.smart_promotion_catalog_v1(text, uuid, integer, uuid)
  TO service_role;
COMMIT;
