-- Growth Analysis Batch 07 — REVIEW ON STAGING BEFORE RUNNING.
-- Requires Batch 06 public.shadow_growth_problem_memory migration first.
-- This migration creates only growth-owned action state. It never touches
-- reader_daily_activity, users, payments, messages, or existing tables.
-- No HTTP route or scheduler is created; proposals never execute themselves.
BEGIN;

CREATE TABLE public.shadow_growth_action_center (
  action_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  problem_key text NOT NULL REFERENCES public.shadow_growth_problem_memory(problem_key),
  action_kind text NOT NULL CHECK (action_kind IN (
    'technical_investigation', 'onboarding_review', 'content_update_review',
    'campaign_review', 'manual_review'
  )),
  summary text NOT NULL CHECK (length(summary) BETWEEN 12 AND 500),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN (
    'proposed','approved','rejected','in_progress','awaiting_verification',
    'evidence_recorded','closed_improved','closed_no_improvement',
    'closed_inconclusive','cancelled'
  )),
  verification jsonb,
  work_started_at timestamptz,
  work_completed_at timestamptz,
  CHECK (work_completed_at IS NULL OR (work_started_at IS NOT NULL AND work_completed_at >= work_started_at)),
  events jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
    jsonb_typeof(events) = 'array' AND pg_column_size(events) <= 9000
  ),
  version integer NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 12),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(problem_key, action_kind)
);

CREATE INDEX shadow_growth_action_center_created_idx
  ON public.shadow_growth_action_center (created_at DESC, action_id DESC);
ALTER TABLE public.shadow_growth_action_center ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_growth_action_center FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.shadow_growth_action_center TO service_role;

-- SECURITY DEFINER is used for small atomic writes only. Both functions are
-- explicitly revoked from public clients and executable only by service_role.
-- The caller MUST be a trusted backend component following verified Admin auth.
CREATE FUNCTION public.propose_shadow_growth_action_v1(
  p_problem_key text, p_kind text, p_summary text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE v_action public.shadow_growth_action_center%ROWTYPE;
BEGIN
  IF p_problem_key IS NULL OR p_problem_key !~
     '^(daily|weekly|monthly):decline_(active_readers|registrations|new_readers|returning_readers|recovered_readers)$'
     OR p_kind IS NULL OR p_kind NOT IN
       ('technical_investigation','onboarding_review','content_update_review','campaign_review','manual_review')
     OR p_summary IS NULL OR length(trim(p_summary)) NOT BETWEEN 12 AND 500
     OR p_summary ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'GROWTH_INVALID_PROPOSAL' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.shadow_growth_problem_memory
                 WHERE problem_key = p_problem_key AND status = 'open') THEN
    RAISE EXCEPTION 'GROWTH_PROBLEM_NOT_OPEN' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.shadow_growth_action_center (
      problem_key, action_kind, summary, events
  ) VALUES (p_problem_key, p_kind, trim(p_summary),
      jsonb_build_array(jsonb_build_object('event','proposed','at',now(),'actor','system')))
  ON CONFLICT (problem_key, action_kind) DO NOTHING
  RETURNING * INTO v_action;
  IF NOT FOUND THEN
    SELECT * INTO STRICT v_action FROM public.shadow_growth_action_center
    WHERE problem_key=p_problem_key AND action_kind=p_kind;
  END IF;
  RETURN jsonb_build_object('action_id',v_action.action_id,
    'status',v_action.status,'version',v_action.version);
END;
$fn$;

CREATE FUNCTION public.transition_shadow_growth_action_v1(
  p_action_id uuid, p_expected text, p_next text, p_actor text,
  p_note text DEFAULT NULL, p_verification jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE v_action public.shadow_growth_action_center%ROWTYPE;
  v_result text; v_ok boolean := false;
BEGIN
  IF p_action_id IS NULL OR p_actor IS NULL OR
      p_actor !~ '^[A-Za-z0-9_-]{3,128}$' OR
      p_expected IS NULL OR p_next IS NULL OR
      length(coalesce(p_note,'')) > 300 OR coalesce(p_note,'') ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'GROWTH_INVALID_TRANSITION' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_action FROM public.shadow_growth_action_center
    WHERE action_id=p_action_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'GROWTH_ACTION_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF v_action.status <> p_expected THEN
    RAISE EXCEPTION 'GROWTH_ACTION_STATE_CONFLICT' USING ERRCODE='40001';
  END IF;
  v_ok := (p_expected='proposed' AND p_next IN ('approved','rejected'))
       OR (p_expected='approved' AND p_next IN ('in_progress','cancelled'))
       OR (p_expected='in_progress' AND p_next IN ('awaiting_verification','cancelled'))
       OR (p_expected='awaiting_verification' AND p_next IN ('evidence_recorded','cancelled'))
       OR (p_expected='evidence_recorded' AND p_next IN
         ('closed_improved','closed_no_improvement','closed_inconclusive','cancelled'));
  IF NOT v_ok THEN RAISE EXCEPTION 'GROWTH_INVALID_TRANSITION' USING ERRCODE='22023'; END IF;
  IF p_next IN ('rejected','cancelled','closed_improved','closed_no_improvement','closed_inconclusive')
     AND length(trim(coalesce(p_note,''))) < 12 THEN
    RAISE EXCEPTION 'GROWTH_REASON_REQUIRED' USING ERRCODE='22023';
  END IF;
  IF p_next='evidence_recorded' THEN
    IF p_verification IS NULL OR jsonb_typeof(p_verification) <> 'object' OR
       pg_column_size(p_verification)>2000 OR
       coalesce(p_verification->>'result','') NOT IN
         ('observed_improvement','no_observed_improvement','inconclusive') OR
       coalesce(p_verification->>'metric','') NOT IN
         ('active_readers','registrations','new_readers','returning_readers','recovered_readers') OR
       coalesce(p_verification->>'definition','') <> 'observed_signal_not_causal_proof' OR
       coalesce(p_verification->>'metric','') <> split_part(v_action.problem_key,':decline_',2) OR
       coalesce(jsonb_typeof(p_verification->'baseline_mean'),'missing') NOT IN ('number','null') OR
       coalesce(jsonb_typeof(p_verification->'after_mean'),'missing') NOT IN ('number','null') OR
       coalesce(jsonb_typeof(p_verification->'observed_days'),'missing') <> 'number' OR
       coalesce(p_verification->>'observed_days','') !~ '^[0-9]{1,2}$' OR
       (p_verification->>'observed_days')::integer > 14 OR
       coalesce(p_verification->>'baseline_end','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR
       coalesce(p_verification->>'after_start','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR
       coalesce(p_verification->>'after_end','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR
       v_action.work_started_at IS NULL OR v_action.work_completed_at IS NULL
    THEN RAISE EXCEPTION 'GROWTH_INVALID_VERIFICATION' USING ERRCODE='22023'; END IF;
    IF (p_verification->>'baseline_end')::date >= (v_action.work_started_at AT TIME ZONE 'Asia/Phnom_Penh')::date OR
       (p_verification->>'after_start')::date <= (v_action.work_completed_at AT TIME ZONE 'Asia/Phnom_Penh')::date OR
       (p_verification->>'after_end')::date >= (now() AT TIME ZONE 'Asia/Phnom_Penh')::date THEN
      RAISE EXCEPTION 'GROWTH_VERIFICATION_OUT_OF_PERIOD' USING ERRCODE='22023';
    END IF;
  ELSIF p_verification IS NOT NULL THEN
    RAISE EXCEPTION 'GROWTH_VERIFICATION_NOT_ALLOWED' USING ERRCODE='22023';
  END IF;
  IF p_expected='evidence_recorded' THEN
    v_result:=v_action.verification->>'result';
    IF (p_next='closed_improved' AND v_result IS DISTINCT FROM 'observed_improvement') OR
       (p_next='closed_no_improvement' AND v_result IS DISTINCT FROM 'no_observed_improvement') OR
       (p_next='closed_inconclusive' AND v_result IS DISTINCT FROM 'inconclusive') THEN
      RAISE EXCEPTION 'GROWTH_VERIFICATION_RESULT_MISMATCH' USING ERRCODE='22023';
    END IF;
  END IF;
  UPDATE public.shadow_growth_action_center SET
    status=p_next, version=version+1, updated_at=now(),
    work_started_at=CASE WHEN p_next='in_progress' THEN now() ELSE work_started_at END,
    work_completed_at=CASE WHEN p_next='awaiting_verification' THEN now() ELSE work_completed_at END,
    verification=CASE WHEN p_next='evidence_recorded' THEN p_verification ELSE verification END,
    events=events || jsonb_build_array(jsonb_build_object(
      'event',p_next,'at',now(),'actor',p_actor,'note',nullif(trim(coalesce(p_note,'')),'')))
  WHERE action_id=p_action_id AND status=p_expected
  RETURNING * INTO STRICT v_action;
  RETURN jsonb_build_object('action_id',v_action.action_id,
    'status',v_action.status,'version',v_action.version);
END;
$fn$;

REVOKE ALL ON FUNCTION public.propose_shadow_growth_action_v1(text,text,text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.transition_shadow_growth_action_v1(uuid,text,text,text,text,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.propose_shadow_growth_action_v1(text,text,text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.transition_shadow_growth_action_v1(uuid,text,text,text,text,jsonb)
  TO service_role;
COMMIT;
-- Rollback ONLY for a fresh unpopulated staging installation:
-- DROP FUNCTION public.transition_shadow_growth_action_v1(uuid,text,text,text,text,jsonb);
-- DROP FUNCTION public.propose_shadow_growth_action_v1(text,text,text);
-- DROP TABLE public.shadow_growth_action_center;
