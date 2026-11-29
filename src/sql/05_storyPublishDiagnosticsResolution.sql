BEGIN;
SELECT pg_advisory_xact_lock(763140291);

ALTER TABLE public.story_publish_alert_outbox_v1
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
  ADD COLUMN IF NOT EXISTS resolution_code text,
  ADD COLUMN IF NOT EXISTS resolution_evidence jsonb;

CREATE INDEX IF NOT EXISTS story_publish_alert_unresolved_v1_idx
ON public.story_publish_alert_outbox_v1(created_at,alert_id)
WHERE resolved_at IS NULL;

CREATE INDEX IF NOT EXISTS story_publish_alert_resolved_v1_idx
ON public.story_publish_alert_outbox_v1(resolved_at,alert_id)
WHERE resolved_at IS NOT NULL AND delivery_state='sent';

CREATE OR REPLACE FUNCTION public.resolve_story_publish_alerts_v1(p_limit integer DEFAULT 50)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp
AS $$
DECLARE v_count integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid resolution limit' USING ERRCODE='22023';
  END IF;
  WITH candidates AS (
    SELECT a.alert_id,e.published_at,e.first_published_at,e.updated_at AS episode_updated_at,
      s.updated_at AS story_updated_at,q.state AS queue_state
    FROM public.story_publish_alert_outbox_v1 a
    JOIN public.story_publish_attempt_diagnostics_v1 d ON d.trace_id=a.trace_id
    JOIN public.story_publish_recovery_v1 q ON q.episode_id=d.episode_id AND q.story_id=d.story_id
      AND q.due_at=d.due_at AND q.first_attempt_at=d.first_attempt_at
    JOIN public.episodes e ON e.id=d.episode_id AND e.story_id=d.story_id
    JOIN public.stories s ON s.id=d.story_id
    JOIN public.author_pages ap ON ap.id=s.author_id AND ap.status='active'
    WHERE a.resolved_at IS NULL AND d.outcome='failed'
      AND e.status='published' AND e.deleted_at IS NULL AND e.scheduled_at IS NULL
      AND e.published_at IS NOT NULL AND e.published_at<=now()
      AND e.first_published_at IS NOT NULL AND e.first_published_at<=now()
      AND e.updated_at>=d.attempted_at
      AND s.status='published' AND s.deleted_at IS NULL
      AND COALESCE(s.admin_visibility_status,'active')='active'
    ORDER BY a.created_at,a.alert_id LIMIT p_limit FOR UPDATE OF a SKIP LOCKED
  )
  UPDATE public.story_publish_alert_outbox_v1 a
  SET resolved_at=clock_timestamp(),resolution_code='DATABASE_PUBLICATION_VERIFIED',
    resolution_evidence=jsonb_build_object('episode_status','published','story_status','published',
      'published_at',c.published_at,'first_published_at',c.first_published_at,
      'episode_updated_at',c.episode_updated_at,'story_updated_at',c.story_updated_at,
      'queue_state',c.queue_state,'scope','database_eligibility_only')
  FROM candidates c WHERE a.alert_id=c.alert_id AND a.resolved_at IS NULL;
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_story_publish_alerts_v1(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_story_publish_alerts_v1(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.reconcile_story_publish_alerts_v1(p_limit integer DEFAULT 50)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp
AS $$
DECLARE v_id uuid; v_count integer:=0; v_inserted integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid reconciliation limit' USING ERRCODE='22023';
  END IF;
  FOR v_id IN
    SELECT q.episode_id FROM public.story_publish_recovery_v1 q
    WHERE q.state='failed' AND q.finished_at>=now()-interval '30 days'
      AND q.first_attempt_at IS NOT NULL AND q.last_attempt_at IS NOT NULL AND q.attempt_count>0
      AND NOT EXISTS (SELECT 1 FROM public.story_publish_attempt_diagnostics_v1 d
        WHERE d.episode_id=q.episode_id AND d.due_at=q.due_at
          AND d.first_attempt_at=q.first_attempt_at AND d.attempt_number=q.attempt_count)
    ORDER BY q.finished_at,q.episode_id LIMIT p_limit FOR UPDATE OF q SKIP LOCKED
  LOOP
    PERFORM public.record_story_publish_attempt_v1(v_id,'DIAGNOSTICS_RECONCILIATION',
      jsonb_build_object('episode_status','published','story_status','published'),
      jsonb_build_object('original_stage_available',false,'reconstructed_from_queue',true));
    v_count:=v_count+1;
  END LOOP;
  WITH candidates AS (
    SELECT d.trace_id FROM public.story_publish_attempt_diagnostics_v1 d
    WHERE d.outcome='failed' AND NOT EXISTS (
      SELECT 1 FROM public.story_publish_alert_outbox_v1 a WHERE a.trace_id=d.trace_id)
    ORDER BY d.recorded_at,d.trace_id LIMIT p_limit
  )
  INSERT INTO public.story_publish_alert_outbox_v1(trace_id)
  SELECT trace_id FROM candidates ON CONFLICT(trace_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted=ROW_COUNT;
  RETURN v_count+v_inserted;
END;
$$;
REVOKE ALL ON FUNCTION public.reconcile_story_publish_alerts_v1(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_story_publish_alerts_v1(integer) TO service_role;
COMMIT;
