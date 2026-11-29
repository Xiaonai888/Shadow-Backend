BEGIN;

CREATE INDEX IF NOT EXISTS story_publish_recovery_v1_finished_idx
ON public.story_publish_recovery_v1 (finished_at DESC, episode_id)
WHERE state IN ('succeeded','recovered','failed');

CREATE OR REPLACE FUNCTION public.get_story_publish_recovery_monitor_v1(
  p_from date,
  p_to date,
  p_state text DEFAULT NULL,
  p_page integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Phnom_Penh')::date;
  v_today_start timestamptz := v_today::timestamp AT TIME ZONE 'Asia/Phnom_Penh';
  v_today_end timestamptz := (v_today + 1)::timestamp AT TIME ZONE 'Asia/Phnom_Penh';
  v_from timestamptz;
  v_to timestamptz;
  v_stats jsonb;
  v_rows jsonb;
  v_more boolean;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_to > v_today
    OR p_to - p_from > 30 OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 100
    OR (p_state IS NOT NULL AND p_state NOT IN ('pending','retrying','succeeded','recovered','failed','cancelled')) THEN
    RAISE EXCEPTION 'Invalid publish recovery report filters' USING ERRCODE = '22023';
  END IF;

  v_from := p_from::timestamp AT TIME ZONE 'Asia/Phnom_Penh';
  v_to := (p_to + 1)::timestamp AT TIME ZONE 'Asia/Phnom_Penh';

  SELECT jsonb_build_object(
    'published_today', count(*) FILTER (WHERE state IN ('succeeded','recovered')),
    'recovered_today', count(*) FILTER (WHERE state = 'recovered'),
    'failed_today', count(*) FILTER (WHERE state = 'failed')
  ) INTO v_stats
  FROM public.story_publish_recovery_v1
  WHERE finished_at >= v_today_start AND finished_at < v_today_end
    AND state IN ('succeeded','recovered','failed');

  SELECT v_stats || jsonb_build_object(
    'pending_recovery', count(*) FILTER (WHERE state IN ('pending','retrying') AND due_at <= now()),
    'scheduled_future', count(*) FILTER (WHERE state = 'pending' AND due_at > now())
  ) INTO v_stats
  FROM public.story_publish_recovery_v1
  WHERE state IN ('pending','retrying');

  WITH page_rows AS (
    SELECT q.episode_id, q.story_id, q.due_at, q.state, q.attempt_count,
      q.first_attempt_at, q.last_attempt_at, q.next_attempt_at, q.finished_at,
      q.last_error_code, q.last_sqlstate, q.cache_repaired,
      q.update_today_candidate, q.updated_at,
      s.title AS story_title, e.title AS episode_title, e.episode_number
    FROM public.story_publish_recovery_v1 q
    LEFT JOIN public.stories s ON s.id=q.story_id
    LEFT JOIN public.episodes e ON e.id=q.episode_id
    WHERE q.updated_at >= v_from AND q.updated_at < v_to
      AND (p_state IS NULL OR q.state = p_state)
    ORDER BY q.updated_at DESC, q.episode_id DESC
    OFFSET (p_page-1)*10 LIMIT 11
  ), visible_rows AS (
    SELECT * FROM page_rows ORDER BY updated_at DESC, episode_id DESC LIMIT 10
  )
  SELECT COALESCE((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.updated_at DESC,v.episode_id DESC) FROM visible_rows v),'[]'::jsonb),
    (SELECT count(*) > 10 FROM page_rows)
  INTO v_rows,v_more;

  RETURN jsonb_build_object('today',v_today,'timezone','Asia/Phnom_Penh',
    'summary',v_stats,'history',v_rows,'page',p_page,'page_size',10,
    'has_more',v_more AND p_page < 100,'from',p_from,'to',p_to,'state',p_state);
END;
$$;

REVOKE ALL ON FUNCTION public.get_story_publish_recovery_monitor_v1(date,date,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_story_publish_recovery_monitor_v1(date,date,text,integer) TO service_role;

COMMIT;
