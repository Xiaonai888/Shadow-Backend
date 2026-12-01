BEGIN;

CREATE OR REPLACE FUNCTION public.shadow_comment_reply_page_batch_v1(
  p_story_id uuid,
  p_episode_id uuid,
  p_parent_ids uuid[],
  p_page integer,
  p_limit integer
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
  WITH parents AS (
    SELECT DISTINCT x.id
    FROM unnest(p_parent_ids) AS x(id)
    WHERE x.id IS NOT NULL
      AND p_story_id IS NOT NULL
      AND cardinality(p_parent_ids) BETWEEN 1 AND 200
      AND p_page >= 1
      AND p_limit BETWEEN 1 AND 20
  ), results AS (
    SELECT p.id AS parent_id, totals.total, page_rows.rows
    FROM parents p
    CROSS JOIN LATERAL (
      SELECT count(*) AS total
      FROM public.comments c
      WHERE c.parent_id = p.id
        AND c.story_id = p_story_id
        AND ((p_episode_id IS NULL AND c.episode_id IS NULL)
             OR c.episode_id = p_episode_id)
        AND c.is_hidden = false
        AND c.deleted_at IS NULL
    ) totals
    CROSS JOIN LATERAL (
      SELECT COALESCE(jsonb_agg(
        to_jsonb(c) || jsonb_build_object('user', CASE WHEN u.id IS NULL THEN NULL ELSE
          jsonb_build_object('id', u.id, 'name', u.name, 'username', u.username,
                             'avatar_url', u.avatar_url, 'role', u.role) END)
        ORDER BY c.created_at ASC NULLS LAST, c.id ASC), '[]'::jsonb) AS rows
      FROM (
        SELECT r.*
        FROM public.comments r
        WHERE r.parent_id = p.id
          AND r.story_id = p_story_id
          AND ((p_episode_id IS NULL AND r.episode_id IS NULL)
               OR r.episode_id = p_episode_id)
          AND r.is_hidden = false
          AND r.deleted_at IS NULL
        ORDER BY r.created_at ASC NULLS LAST, r.id ASC
        LIMIT CASE WHEN p_limit BETWEEN 1 AND 20 THEN p_limit ELSE 0 END
        OFFSET CASE WHEN p_page >= 1 AND p_limit BETWEEN 1 AND 20
                    THEN (p_page::bigint - 1) * p_limit ELSE 0 END
      ) c
      LEFT JOIN public.users u ON u.id = c.user_id
    ) page_rows
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'parent_id', parent_id, 'total', total, 'rows', rows
  ) ORDER BY parent_id), '[]'::jsonb)
  FROM results;
$fn$;

REVOKE ALL ON FUNCTION public.shadow_comment_reply_page_batch_v1(uuid, uuid, uuid[], integer, integer)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_comment_reply_page_batch_v1(uuid, uuid, uuid[], integer, integer)
TO service_role;

COMMIT;
