BEGIN;

CREATE OR REPLACE FUNCTION public.shadow_task_overview_snapshot_v1(
  p_user_id uuid,
  p_reward_date date
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
  SELECT CASE
    WHEN p_user_id IS NULL OR p_reward_date IS DISTINCT FROM
      (now() AT TIME ZONE 'Asia/Phnom_Penh')::date
    THEN NULL::jsonb
    ELSE jsonb_build_object(
      'user', (
        SELECT jsonb_build_object(
          'id', u.id, 'role', u.role, 'is_premium', u.is_premium,
          'premium_expires_at', u.premium_expires_at
        )
        FROM public.users u
        WHERE u.id = p_user_id
      ),
      'wallet', (
        SELECT to_jsonb(w)
        FROM public.user_wallets w
        WHERE w.user_id = p_user_id
      ),
      'check_in', (
        SELECT to_jsonb(c)
        FROM public.reader_checkins c
        WHERE c.user_id = p_user_id
      ),
      'chest', (
        SELECT to_jsonb(c)
        FROM public.reader_reward_chests c
        WHERE c.user_id = p_user_id
      ),
      'reading_reward', (
        SELECT to_jsonb(r)
        FROM public.reader_reading_rewards r
        WHERE r.user_id = p_user_id AND r.reward_date = p_reward_date
      ),
      'daily_vote_claim', (
        SELECT to_jsonb(v)
        FROM public.reader_daily_vote_rewards v
        WHERE v.user_id = p_user_id AND v.reward_date = p_reward_date
      )
    )
  END;
$fn$;

REVOKE ALL ON FUNCTION public.shadow_task_overview_snapshot_v1(uuid, date)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_task_overview_snapshot_v1(uuid, date)
TO service_role;

COMMIT;
