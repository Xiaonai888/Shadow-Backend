BEGIN;

CREATE OR REPLACE FUNCTION public.shadow_task_weekly_session_v1(
  p_user_id uuid,
  p_story_id uuid,
  p_episode_id uuid,
  p_week_start date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_count integer;
  v_claims jsonb;
BEGIN
  IF p_user_id IS NULL OR p_story_id IS NULL OR p_episode_id IS NULL
    OR p_week_start IS DISTINCT FROM date_trunc('week', now() AT TIME ZONE 'Asia/Phnom_Penh')::date THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.stories s
    JOIN public.episodes e ON e.story_id = s.id
    WHERE s.id = p_story_id
      AND e.id = p_episode_id
      AND s.status = 'published'
      AND s.deleted_at IS NULL
      AND (NOT COALESCE(s.is_shadow_exclusive, false)
           OR COALESCE(s.exclusive_status, '') = 'approved')
      AND e.deleted_at IS NULL
      AND lower(trim(COALESCE(e.status, ''))) = 'published'
      AND (e.first_published_at IS NULL OR e.first_published_at <= now())
  ) THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.reader_weekly_reading_episodes (user_id, week_start, story_id, episode_id)
  VALUES (p_user_id, p_week_start, p_story_id, p_episode_id)
  ON CONFLICT (user_id, week_start, episode_id) DO NOTHING;

  SELECT count(*)::integer INTO v_count
  FROM (
    SELECT 1 FROM public.reader_weekly_reading_episodes
    WHERE user_id = p_user_id AND week_start = p_week_start
    LIMIT 100
  ) AS counted;

  IF v_count > 0 AND v_count % 10 = 0 THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'milestone', c.milestone,
      'vouchers', c.vouchers,
      'auto_claimed', c.auto_claimed,
      'claimed_at', c.claimed_at
    ) ORDER BY c.milestone), '[]'::jsonb)
    INTO v_claims
    FROM public.reader_weekly_reading_claims c
    WHERE c.user_id = p_user_id AND c.week_start = p_week_start;
  END IF;

  RETURN jsonb_build_object('episodes_read', v_count, 'claims', v_claims);
END;
$fn$;

REVOKE ALL ON FUNCTION public.shadow_task_weekly_session_v1(uuid, uuid, uuid, date)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_task_weekly_session_v1(uuid, uuid, uuid, date)
TO service_role;

COMMIT;
