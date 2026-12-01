BEGIN;
CREATE OR REPLACE FUNCTION public.discover_control_latest_posts_v1(
  p_author_page_ids uuid[],
  p_snapshot_at timestamptz
)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
  SELECT CASE WHEN p_snapshot_at IS NULL OR COALESCE(cardinality(p_author_page_ids), 0) > 10
    THEN NULL::jsonb
    ELSE COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC, p.id DESC)
      FROM (SELECT DISTINCT id FROM unnest(p_author_page_ids) AS ids(id) WHERE id IS NOT NULL) a
      CROSS JOIN LATERAL (
        SELECT x.id, x.author_page_id, x.user_id, x.post_type, x.content,
          x.image_urls, x.status, x.like_count, x.comment_count, x.echo_count,
          x.created_at, x.updated_at
        FROM public.author_page_posts x
        WHERE x.author_page_id = a.id AND x.status = 'active'
          AND x.created_at <= p_snapshot_at
        ORDER BY x.created_at DESC, x.id DESC
        LIMIT 1
      ) p
    ), '[]'::jsonb)
  END;
$fn$;
REVOKE ALL ON FUNCTION public.discover_control_latest_posts_v1(uuid[], timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.discover_control_latest_posts_v1(uuid[], timestamptz) TO service_role;
COMMIT;
