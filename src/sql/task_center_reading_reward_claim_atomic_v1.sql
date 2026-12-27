-- Task Center: atomic daily reading milestone reward claim.
-- Install before enabling the controller RPC path. No client execution privileges.
BEGIN;

CREATE OR REPLACE FUNCTION public.claim_task_center_reading_reward_v1(
  p_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $fn$
DECLARE
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Phnom_Penh')::date;
  v_now timestamptz := clock_timestamp();
  v_reading public.reader_reading_rewards%ROWTYPE;
  v_wallet public.user_wallets%ROWTYPE;
  v_history public.reader_reward_history%ROWTYPE;
  v_milestone integer;
  v_seconds integer[] := ARRAY[60,300,600,1200,1800];
  v_coins integer[] := ARRAY[5,5,10,15,15];
  v_new_claims jsonb;
  v_reward integer := 0;
  v_claims_type text;
  v_new_minutes jsonb := '[]'::jsonb;
  v_i integer;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('ok',false,'status',400,'message','Invalid reader');
  END IF;

  -- The reward row is the serialization point for concurrent claims.
  SELECT * INTO v_reading FROM public.reader_reading_rewards
    WHERE user_id = p_user_id AND reward_date = v_today FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok',false,'status',400,'message','No reading reward available to claim');
  END IF;
  IF v_reading.active_seconds IS NULL OR v_reading.active_seconds < 0 OR
     v_reading.active_seconds > 1800 THEN
    RAISE EXCEPTION 'Invalid reading reward state';
  END IF;

  v_claims_type := pg_catalog.pg_typeof(v_reading.claimed_milestones)::text;
  v_new_claims := COALESCE(to_jsonb(v_reading.claimed_milestones), '[]'::jsonb);
  IF jsonb_typeof(v_new_claims) <> 'array' THEN
    RAISE EXCEPTION 'Invalid reading reward milestones state';
  END IF;
  FOR v_i IN 1..array_length(v_seconds, 1) LOOP
    v_milestone := v_seconds[v_i];
    IF v_reading.active_seconds >= v_milestone AND
       NOT (v_new_claims @> jsonb_build_array(v_milestone)) THEN
      v_reward := v_reward + v_coins[v_i];
      v_new_claims := v_new_claims || jsonb_build_array(v_milestone);
      v_new_minutes := v_new_minutes || to_jsonb(v_milestone / 60);
    END IF;
  END LOOP;
  IF v_reward = 0 THEN
    RETURN jsonb_build_object('ok',false,'status',400,
      'message','No reading reward available to claim','reading_reward',to_jsonb(v_reading));
  END IF;

  UPDATE public.user_wallets
    SET gem_balance = COALESCE(gem_balance,0) + v_reward, updated_at = v_now
    WHERE user_id = p_user_id RETURNING * INTO v_wallet;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reader wallet not found'; END IF;

  -- Support either jsonb or integer[] deployed milestone storage without
  -- changing the existing column type. SQL text is fixed, not user supplied.
  IF v_claims_type = 'jsonb' THEN
    EXECUTE 'UPDATE public.reader_reading_rewards SET claimed_milestones = $1, updated_at = $2 WHERE id = $3 AND user_id = $4 RETURNING *'
      INTO v_reading USING v_new_claims, v_now, v_reading.id, p_user_id;
  ELSIF v_claims_type = 'integer[]' THEN
    EXECUTE 'UPDATE public.reader_reading_rewards SET claimed_milestones = $1, updated_at = $2 WHERE id = $3 AND user_id = $4 RETURNING *'
      INTO v_reading USING ARRAY(SELECT value::integer FROM jsonb_array_elements_text(v_new_claims) AS claim(value) ORDER BY value::integer),
      v_now, v_reading.id, p_user_id;
  ELSE
    RAISE EXCEPTION 'Unsupported reading reward milestone storage type';
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reading reward update failed'; END IF;

  INSERT INTO public.reader_reward_history
    (user_id,source_key,source_title,amount_gems,amount_vouchers,story_cards,metadata)
  VALUES (p_user_id,'reading_time_bonus','Read & Earn',v_reward,0,0,
    jsonb_build_object('coins',v_reward,'active_seconds',v_reading.active_seconds,
      'claimed_milestones',v_new_minutes))
    RETURNING * INTO v_history;

  RETURN jsonb_build_object('ok',true,'wallet',to_jsonb(v_wallet),
    'reading_reward',to_jsonb(v_reading),'reward_coins',v_reward,
    'history_item',to_jsonb(v_history));
END;
$fn$;

REVOKE ALL ON FUNCTION public.claim_task_center_reading_reward_v1(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_task_center_reading_reward_v1(uuid)
  TO service_role;
COMMIT;
