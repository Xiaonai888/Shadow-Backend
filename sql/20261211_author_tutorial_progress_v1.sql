BEGIN;

-- Initialize only once.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'users'
      AND column_name = 'author_tutorial_progress'
  ) THEN

    ALTER TABLE public.users
    ADD COLUMN author_tutorial_progress jsonb
    NOT NULL DEFAULT '{}'::jsonb;

    -- One-time migration for experienced authors.
    WITH experienced AS (
      SELECT DISTINCT
        s.user_id,
        COALESCE(
          NULLIF(s.story_type::text, ''),
          'novel'
        ) AS guide_type
      FROM public.stories s
      JOIN public.episodes e
        ON e.story_id = s.id
       AND e.user_id = s.user_id
      WHERE s.user_id IS NOT NULL
        AND (
          e.first_published_at IS NOT NULL
          OR e.status = 'published'
        )
    ),
    progress AS (
      SELECT
        user_id,
        jsonb_object_agg(
          guide_type || ':completed',
          true
        ) AS state
      FROM experienced
      WHERE guide_type IN (
        'novel',
        'manga',
        'chat_story'
      )
      GROUP BY user_id
    )
    UPDATE public.users u
    SET author_tutorial_progress =
      u.author_tutorial_progress || p.state
    FROM progress p
    WHERE u.id = p.user_id;

  END IF;
END;
$$;

-- Atomic, permanent and idempotent save.
CREATE OR REPLACE FUNCTION
public.save_author_tutorial_progress_v1(
  p_user_id uuid,
  p_type text,
  p_stage text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_key text;
  v_result jsonb;
BEGIN

  IF p_type IS NULL
     OR p_type NOT IN (
       'novel',
       'manga',
       'chat_story'
     )
  THEN
    RAISE EXCEPTION 'INVALID_TUTORIAL_TYPE';
  END IF;

  IF p_stage IS NULL
     OR p_stage NOT IN (
       'story',
       'editor',
       'pages',
       'publish',
       'skip-all'
     )
  THEN
    RAISE EXCEPTION 'INVALID_TUTORIAL_STAGE';
  END IF;

  IF p_type = 'novel'
     AND p_stage = 'pages'
  THEN
    RAISE EXCEPTION 'INVALID_TUTORIAL_STAGE';
  END IF;

  IF p_type = 'chat_story'
     AND p_stage NOT IN (
       'editor',
       'skip-all'
     )
  THEN
    RAISE EXCEPTION 'INVALID_TUTORIAL_STAGE';
  END IF;

  v_key := p_type || ':' || p_stage;

  -- Do not write again when already completed.
  UPDATE public.users
  SET author_tutorial_progress =
    author_tutorial_progress
    || jsonb_build_object(v_key, true)
  WHERE id = p_user_id
    AND is_active = true
    AND NOT (
      author_tutorial_progress ? v_key
    )
    AND NOT (
      author_tutorial_progress
      ? (p_type || ':completed')
    )
    AND NOT (
      author_tutorial_progress
      ? (p_type || ':skip-all')
    )
  RETURNING author_tutorial_progress
  INTO v_result;

  -- Repeated requests return existing state.
  IF v_result IS NULL THEN
    SELECT author_tutorial_progress
    INTO v_result
    FROM public.users
    WHERE id = p_user_id
      AND is_active = true;
  END IF;

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'ACCOUNT_NOT_AVAILABLE';
  END IF;

  RETURN v_result;

END;
$$;

REVOKE ALL ON FUNCTION
public.save_author_tutorial_progress_v1(
  uuid, text, text
)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
public.save_author_tutorial_progress_v1(
  uuid, text, text
)
TO service_role;

COMMIT;
