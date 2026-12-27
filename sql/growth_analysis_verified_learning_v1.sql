BEGIN;
-- Atomic learning on existing authorized action closure. One compact lesson per problem/kind.
CREATE TABLE IF NOT EXISTS public.shadow_growth_verified_learning (
 problem_key text NOT NULL REFERENCES public.shadow_growth_problem_memory(problem_key),
 action_kind text NOT NULL CHECK(action_kind IN ('technical_investigation','onboarding_review','content_update_review','campaign_review','manual_review')),
 action_id uuid NOT NULL REFERENCES public.shadow_growth_action_center(action_id),
 outcome text NOT NULL CHECK(outcome IN ('closed_improved','closed_no_improvement','closed_inconclusive')),
 summary text NOT NULL CHECK(length(summary)<=500),
 verified_at timestamptz NOT NULL,
 evidence jsonb NOT NULL CHECK(pg_column_size(evidence)<=2000),
 PRIMARY KEY(problem_key,action_kind)
);
ALTER TABLE public.shadow_growth_verified_learning ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_growth_verified_learning FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.shadow_growth_verified_learning TO service_role;
CREATE OR REPLACE FUNCTION public.capture_shadow_growth_learning_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF OLD.status <> 'evidence_recorded' OR NEW.status NOT IN ('closed_improved','closed_no_improvement','closed_inconclusive') THEN RETURN NEW; END IF;
 IF NEW.verification->>'result' IS DISTINCT FROM CASE NEW.status WHEN 'closed_improved' THEN 'observed_improvement' WHEN 'closed_no_improvement' THEN 'no_observed_improvement' ELSE 'inconclusive' END THEN
 RAISE EXCEPTION 'GROWTH_LEARNING_RESULT_MISMATCH'; END IF;
 INSERT INTO public.shadow_growth_verified_learning AS l(problem_key,action_kind,action_id,outcome,summary,verified_at,evidence)
 VALUES(NEW.problem_key,NEW.action_kind,NEW.action_id,NEW.status,NEW.summary,NEW.updated_at,NEW.verification)
 ON CONFLICT(problem_key,action_kind) DO UPDATE SET action_id=excluded.action_id,outcome=excluded.outcome,summary=excluded.summary,verified_at=excluded.verified_at,evidence=excluded.evidence WHERE excluded.verified_at>l.verified_at;
 -- Improvement is directional evidence, not proof of resolution. Keep problem open.
 IF NEW.status='closed_improved' THEN
 UPDATE public.shadow_growth_problem_memory SET verified_solution=left('Observed improvement (not causal proof): '||NEW.summary,2000)
 WHERE problem_key=NEW.problem_key AND last_seen <= (NEW.verification->>'after_end')::date;
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.capture_shadow_growth_learning_v1() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS shadow_growth_capture_learning ON public.shadow_growth_action_center;
CREATE TRIGGER shadow_growth_capture_learning AFTER UPDATE OF status ON public.shadow_growth_action_center FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.capture_shadow_growth_learning_v1();
COMMIT;
