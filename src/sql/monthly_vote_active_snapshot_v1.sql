BEGIN;

CREATE OR REPLACE FUNCTION public.shadow_monthly_vote_active_snapshot_v1(p_at timestamptz)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
  WITH campaign AS MATERIALIZED (
    SELECT id, month_key, title, starts_at, ends_at, status
    FROM public.monthly_vote_campaigns
    WHERE status = 'active' AND starts_at <= p_at AND ends_at > p_at
    ORDER BY starts_at DESC, id
    LIMIT 1
  ), candidates AS (
    SELECT c.id, c.candidate_type, c.entity_id, c.display_name,
      c.display_subtitle, c.image_url, c.vote_count, c.created_at
    FROM public.monthly_vote_candidates c
    JOIN campaign a ON a.id = c.campaign_id
    WHERE c.is_active = true
    ORDER BY c.vote_count DESC NULLS FIRST, c.created_at ASC NULLS LAST, c.id
    LIMIT 1000
  ), design AS (
    SELECT d.badge_text, d.hero_title, d.hero_description, d.hero_image_url,
      d.background_type, d.background_value, d.text_color, d.accent_color,
      d.cta_text, d.cta_url, d.show_hero_image, d.show_countdown,
      d.show_vote_balance, d.show_top_three, d.show_candidate_list
    FROM public.monthly_vote_campaign_designs d
    JOIN campaign a ON a.id = d.campaign_id
    WHERE d.is_published = true
  ), announcements AS (
    SELECT n.id, n.badge_text, n.title, n.description, n.image_url,
      n.button_text, n.button_url, n.background_color, n.text_color,
      n.accent_color, n.starts_at, n.ends_at, n.sort_order, n.created_at
    FROM public.monthly_vote_announcements n
    JOIN campaign a ON a.id = n.campaign_id
    WHERE n.is_visible = true
    ORDER BY n.sort_order ASC NULLS LAST, n.created_at ASC NULLS LAST, n.id
    LIMIT 1000
  )
  SELECT jsonb_build_object(
    'campaign', (SELECT to_jsonb(a) FROM campaign a),
    'candidates', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.vote_count DESC NULLS FIRST, c.created_at ASC NULLS LAST, c.id) FROM candidates c), '[]'::jsonb),
    'design', (SELECT to_jsonb(d) FROM design d),
    'announcements', COALESCE((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.sort_order ASC NULLS LAST, n.created_at ASC NULLS LAST, n.id) FROM announcements n), '[]'::jsonb)
  );
$fn$;

REVOKE ALL ON FUNCTION public.shadow_monthly_vote_active_snapshot_v1(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_monthly_vote_active_snapshot_v1(timestamptz) TO service_role;

COMMIT;
