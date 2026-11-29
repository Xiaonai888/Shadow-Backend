BEGIN;
SELECT pg_advisory_xact_lock(763140291);

CREATE TABLE IF NOT EXISTS public.story_publish_attempt_diagnostics_v1 (
  trace_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id uuid NOT NULL,
  story_id uuid NOT NULL,
  due_at timestamptz NOT NULL,
  first_attempt_at timestamptz NOT NULL,
  attempt_number integer NOT NULL CHECK (attempt_number > 0),
  attempted_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  outcome text NOT NULL CHECK (outcome IN ('retrying','failed','recovered')),
  failed_stage text NOT NULL,
  error_code text,
  sqlstate text,
  error_message text,
  source_function text NOT NULL DEFAULT 'publish_due_shadow_story_episodes',
  story_title text,
  story_type text,
  author_id uuid,
  author_username text,
  episode_title text,
  episode_number integer,
  expected jsonb NOT NULL DEFAULT '{}'::jsonb,
  observed jsonb NOT NULL DEFAULT '{}'::jsonb,
  persisted_after_transaction jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (episode_id, due_at, first_attempt_at, attempt_number)
);

CREATE INDEX IF NOT EXISTS story_publish_attempt_diag_recorded_idx
ON public.story_publish_attempt_diagnostics_v1(recorded_at DESC);

CREATE TABLE IF NOT EXISTS public.story_publish_alert_outbox_v1 (
  alert_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trace_id uuid NOT NULL UNIQUE REFERENCES public.story_publish_attempt_diagnostics_v1(trace_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivery_state text NOT NULL DEFAULT 'pending' CHECK (delivery_state IN ('pending','sent','failed')),
  delivery_attempts integer NOT NULL DEFAULT 0 CHECK (delivery_attempts >= 0),
  delivered_at timestamptz,
  last_delivery_error text
);

CREATE INDEX IF NOT EXISTS story_publish_alert_outbox_pending_idx
ON public.story_publish_alert_outbox_v1(created_at, alert_id)
WHERE delivery_state = 'pending';

ALTER TABLE public.story_publish_attempt_diagnostics_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.story_publish_alert_outbox_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.story_publish_attempt_diagnostics_v1, public.story_publish_alert_outbox_v1 FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.story_publish_attempt_diagnostics_v1, public.story_publish_alert_outbox_v1 TO service_role;

CREATE OR REPLACE FUNCTION public.record_story_publish_attempt_v1(
  p_episode_id uuid,
  p_stage text,
  p_expected jsonb,
  p_observed jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_trace uuid;
  v_outcome text;
BEGIN
  INSERT INTO public.story_publish_attempt_diagnostics_v1 (
    episode_id,story_id,due_at,first_attempt_at,attempt_number,attempted_at,outcome,
    failed_stage,error_code,sqlstate,error_message,story_title,story_type,author_id,
    author_username,episode_title,episode_number,expected,observed,persisted_after_transaction
  )
  SELECT q.episode_id,q.story_id,q.due_at,q.first_attempt_at,q.attempt_count,q.last_attempt_at,q.state,
    p_stage,
    CASE WHEN q.state='recovered' THEN NULL ELSE q.last_error_code END,
    CASE WHEN q.state='recovered' THEN NULL ELSE q.last_sqlstate END,
    CASE WHEN q.state='recovered' THEN 'Recovery verified at database level'
      WHEN q.last_error_code='RECOVERY_EPISODE_WRITE_MISSED' THEN 'Scheduled episode update affected no row'
      WHEN q.last_error_code='RECOVERY_EPISODE_VERIFY_FAILED' THEN 'Episode status or publication timestamps failed verification'
      WHEN q.last_error_code='RECOVERY_STORY_VERIFY_FAILED' THEN 'Story status or visibility failed verification'
      WHEN q.last_error_code='RECOVERY_AUTHOR_WORK_NOT_ELIGIBLE' THEN 'Author page is not active or is missing'
      WHEN q.last_error_code='RECOVERY_CACHE_VERSION_FAILED' THEN 'Content version failed to advance'
      ELSE 'Database operation failed; inspect SQLSTATE and failed stage' END,
    left(s.title,300),s.story_type,s.author_id,left(a.page_username,150),left(e.title,300),e.episode_number,
    COALESCE(p_expected,'{}'::jsonb),COALESCE(p_observed,'{}'::jsonb),
    jsonb_build_object('episode_status',e.status,'story_status',s.status,'scheduled_at',e.scheduled_at,
      'published_at',e.published_at,'first_published_at',e.first_published_at,'author_status',a.status,
      'admin_visibility_status',s.admin_visibility_status,'episode_deleted',e.deleted_at IS NOT NULL,
      'story_deleted',s.deleted_at IS NOT NULL,'total_episodes',s.total_episodes)
  FROM public.story_publish_recovery_v1 q
  LEFT JOIN public.stories s ON s.id=q.story_id
  LEFT JOIN public.episodes e ON e.id=q.episode_id
  LEFT JOIN public.author_pages a ON a.id=s.author_id
  WHERE q.episode_id=p_episode_id AND q.state IN ('retrying','failed','recovered')
    AND q.attempt_count>0 AND q.first_attempt_at IS NOT NULL AND q.last_attempt_at IS NOT NULL
  ON CONFLICT (episode_id,due_at,first_attempt_at,attempt_number) DO NOTHING
  RETURNING trace_id,outcome INTO v_trace,v_outcome;

  IF v_outcome='failed' THEN
    INSERT INTO public.story_publish_alert_outbox_v1(trace_id) VALUES(v_trace)
    ON CONFLICT (trace_id) DO NOTHING;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.record_story_publish_attempt_v1(uuid,text,jsonb,jsonb) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
