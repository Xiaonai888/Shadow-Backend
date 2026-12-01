BEGIN;

CREATE OR REPLACE FUNCTION public.shadow_author_dashboard_snapshot_v1(
  p_user_id uuid,
  p_author_page_id uuid,
  p_start_date date,
  p_end_date date
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
  SELECT jsonb_build_object(
    'author_page_id', a.id,
    'summary', (SELECT to_jsonb(s) FROM public.get_author_dashboard_content_summary(a.id) s),
    'analytics', COALESCE((
      SELECT jsonb_agg(to_jsonb(d) ORDER BY d.stat_date)
      FROM (
        SELECT stat_date, page_views, story_reads, interactions, new_followers, comments
        FROM public.author_page_daily_analytics
        WHERE author_page_id = a.id AND stat_date BETWEEN p_start_date AND p_end_date
        ORDER BY stat_date LIMIT 1000
      ) d
    ), '[]'::jsonb),
    'top_stories', COALESCE((
      SELECT jsonb_agg(to_jsonb(s) ORDER BY s.total_views DESC, s.total_likes DESC, s.total_comments DESC)
      FROM (
        SELECT id, title, cover_url, total_episodes, total_views, total_likes, total_comments, created_at, updated_at
        FROM public.stories
        WHERE author_id = a.id AND status = 'published' AND deleted_at IS NULL
        ORDER BY total_views DESC, total_likes DESC, total_comments DESC LIMIT 5
      ) s
    ), '[]'::jsonb),
    'latest_post', (
      SELECT to_jsonb(p) FROM (
        SELECT id, content, image_urls, like_count, comment_count, echo_count, created_at, updated_at
        FROM public.author_page_posts
        WHERE author_page_id = a.id AND status = 'active'
        ORDER BY created_at DESC LIMIT 1
      ) p
    ),
    'recent_comments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('comment', c.comment, 'post', c.post) ORDER BY c.ordinality)
      FROM public.get_author_dashboard_recent_comments(a.id, 3) WITH ORDINALITY c
    ), '[]'::jsonb),
    'notifications', COALESCE((
      SELECT jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC)
      FROM (
        SELECT id, type, title, message, target_url, metadata, is_read, created_at
        FROM public.author_page_notifications
        WHERE author_page_id = a.id
        ORDER BY created_at DESC LIMIT 5
      ) n
    ), '[]'::jsonb),
    'unread_updates', (
      SELECT count(*) FROM public.author_page_notifications
      WHERE author_page_id = a.id AND is_read = false
    )
  )
  FROM public.author_pages a
  WHERE a.id = p_author_page_id AND a.user_id = p_user_id
    AND p_end_date - p_start_date BETWEEN 0 AND 29;
$fn$;

REVOKE ALL ON FUNCTION public.shadow_author_dashboard_snapshot_v1(uuid, uuid, date, date)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_author_dashboard_snapshot_v1(uuid, uuid, date, date)
TO service_role;

COMMIT;
