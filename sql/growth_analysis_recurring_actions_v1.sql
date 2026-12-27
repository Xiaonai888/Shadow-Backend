BEGIN;
ALTER TABLE public.shadow_growth_action_center DROP CONSTRAINT IF EXISTS shadow_growth_action_center_problem_key_action_kind_key;
CREATE UNIQUE INDEX IF NOT EXISTS shadow_growth_one_active_action_idx ON public.shadow_growth_action_center(problem_key,action_kind) WHERE status IN ('proposed','approved','in_progress','awaiting_verification','evidence_recorded');
CREATE INDEX IF NOT EXISTS shadow_growth_action_history_idx ON public.shadow_growth_action_center(problem_key,action_kind,created_at DESC,action_id DESC);
CREATE OR REPLACE FUNCTION public.propose_shadow_growth_action_v1(
  p_problem_key text, p_kind text, p_summary text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE v_action public.shadow_growth_action_center%ROWTYPE; v_seen date;
BEGIN
  IF p_problem_key IS NULL OR p_problem_key !~
     '^(daily|weekly|monthly):decline_(active_readers|registrations|new_readers|returning_readers|recovered_readers)$'
     OR p_kind IS NULL OR p_kind NOT IN
       ('technical_investigation','onboarding_review','content_update_review','campaign_review','manual_review')
     OR p_summary IS NULL OR length(trim(p_summary)) NOT BETWEEN 12 AND 500
     OR p_summary ~ '[[:cntrl:]]'
  THEN RAISE EXCEPTION 'GROWTH_INVALID_PROPOSAL' USING ERRCODE = '22023'; END IF;
  SELECT last_seen INTO v_seen FROM public.shadow_growth_problem_memory
    WHERE problem_key=p_problem_key AND status='open' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'GROWTH_PROBLEM_NOT_OPEN' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_action FROM public.shadow_growth_action_center
    WHERE problem_key=p_problem_key AND action_kind=p_kind
    ORDER BY created_at DESC, action_id DESC LIMIT 1;
  IF NOT FOUND OR (v_action.status IN ('closed_improved','closed_no_improvement','closed_inconclusive','rejected','cancelled')
      AND v_seen > (v_action.updated_at AT TIME ZONE 'Asia/Phnom_Penh')::date) THEN
    INSERT INTO public.shadow_growth_action_center(problem_key,action_kind,summary,events)
    VALUES(p_problem_key,p_kind,trim(p_summary),jsonb_build_array(jsonb_build_object('event','proposed','at',now(),'actor','system')))
    RETURNING * INTO v_action;
  END IF;
  RETURN jsonb_build_object('action_id',v_action.action_id,
    'status',v_action.status,'version',v_action.version);
END;
$fn$;


REVOKE ALL ON FUNCTION public.propose_shadow_growth_action_v1(text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.propose_shadow_growth_action_v1(text,text,text) TO service_role;
COMMIT;
