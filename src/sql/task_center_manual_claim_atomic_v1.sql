-- Shadow Task Center: atomic manual reading mission claim.
-- Apply in Supabase SQL editor BEFORE deploying the controller patch.
-- A failed statement rolls back wallet, progress and history together.
BEGIN;

CREATE OR REPLACE FUNCTION public.claim_task_center_manual_reading_mission_v1(
  p_user_id uuid,
  p_mission_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now AT TIME ZONE 'Asia/Phnom_Penh')::date;
  v_mission public.task_center_reading_missions%ROWTYPE;
  v_progress public.reader_reading_mission_progress%ROWTYPE;
  v_wallet public.user_wallets%ROWTYPE;
  v_history public.reader_reward_history%ROWTYPE;
  v_target integer;
  v_coins integer;
BEGIN
  IF p_user_id IS NULL OR p_mission_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'message', 'Invalid reading mission claim');
  END IF;

  -- Hold the progress row while checking and changing claimed_at.
  SELECT * INTO v_progress FROM public.reader_reading_mission_progress
  WHERE user_id = p_user_id AND mission_id = p_mission_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'message', 'Reading mission is not completed yet');
  END IF;

  -- A previously claimed mission must never pay twice, even with concurrent requests.
  IF v_progress.claimed_at IS NOT NULL
      AND (v_progress.updated_at AT TIME ZONE 'Asia/Phnom_Penh')::date = v_today THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'message', 'Reading mission already claimed', 'progress', to_jsonb(v_progress));
  END IF;

  IF (v_progress.updated_at AT TIME ZONE 'Asia/Phnom_Penh')::date IS DISTINCT FROM v_today THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'message', 'Reading mission is not completed yet');
  END IF;

  SELECT * INTO v_mission FROM public.task_center_reading_missions
  WHERE id = p_mission_id AND is_active = true FOR SHARE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'message', 'Reading mission not found');
  END IF;

  -- Match the existing reader-language audience selection before awarding.
  IF NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = p_user_id AND
      (CASE WHEN COALESCE(u.story_language, 'km') = 'km'
            THEN 'khmer' ELSE 'international' END) = v_mission.audience
  ) THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'message', 'Reading mission audience has changed');
  END IF;

  v_target := v_mission.target_minutes * 60;
  v_coins := v_mission.reward_coins;
  IF v_target IS NULL OR v_target NOT BETWEEN 60 AND 18000
      OR v_coins IS NULL OR v_coins NOT BETWEEN 0 AND 100000 THEN
    RAISE EXCEPTION 'Invalid manual reading mission configuration';
  END IF;
  IF v_progress.completed_at IS NULL AND COALESCE(v_progress.active_seconds, 0) < v_target THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'message', 'Reading mission is not completed yet', 'progress', to_jsonb(v_progress));
  END IF;

  -- Fail closed if the wallet is missing; controller ensures it exists first.
  UPDATE public.user_wallets
  SET gem_balance = COALESCE(gem_balance, 0) + v_coins, updated_at = v_now
  WHERE user_id = p_user_id RETURNING * INTO v_wallet;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reader wallet not found'; END IF;

  UPDATE public.reader_reading_mission_progress
  SET claimed_at = v_now, completed_at = COALESCE(completed_at, v_now), updated_at = v_now
  WHERE id = v_progress.id AND user_id = p_user_id AND claimed_at IS NULL
  RETURNING * INTO v_progress;
  IF NOT FOUND THEN RAISE EXCEPTION 'Concurrent mission claim conflict'; END IF;

  INSERT INTO public.reader_reward_history (
    user_id, source_key, source_title, amount_gems,
    amount_vouchers, story_cards, metadata
  ) VALUES (
    p_user_id, 'reading_mission', COALESCE(v_mission.title, 'Reading Mission'), v_coins,
    0, 0, jsonb_build_object(
      'mission_id', p_mission_id,
      'story_link', v_mission.story_link,
      'target_minutes', v_mission.target_minutes,
      'active_seconds', v_progress.active_seconds,
      'coins', v_coins
    )
  ) RETURNING * INTO v_history;

  RETURN jsonb_build_object(
    'ok', true,
    'wallet', to_jsonb(v_wallet),
    'progress', to_jsonb(v_progress),
    'history_item', to_jsonb(v_history),
    'reward_coins', v_coins
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.claim_task_center_manual_reading_mission_v1(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_task_center_manual_reading_mission_v1(uuid,uuid)
  TO service_role;

COMMIT;
