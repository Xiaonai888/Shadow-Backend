BEGIN;
CREATE TABLE public.shadow_ai_content_budget (
 day date PRIMARY KEY, requests integer NOT NULL DEFAULT 0 CHECK(requests>=0)
);
CREATE TABLE public.shadow_ai_content_usage (
 request_id uuid PRIMARY KEY, actor uuid NOT NULL, language text NOT NULL CHECK(language IN ('km','en','zh','ko','ja')), category_id text NOT NULL REFERENCES public.shadow_ai_content_categories(id), model text NOT NULL, max_output_tokens integer NOT NULL CHECK(max_output_tokens BETWEEN 1 AND 1200), day date NOT NULL REFERENCES public.shadow_ai_content_budget(day), outcome text NOT NULL DEFAULT 'reserved' CHECK(outcome IN ('reserved','ok','error')), input_tokens integer CHECK(input_tokens>=0), output_tokens integer CHECK(output_tokens>=0), created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);
ALTER TABLE public.shadow_ai_content_budget ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_ai_content_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_ai_content_budget,public.shadow_ai_content_usage FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.shadow_aic_budget_reserve_v1(p_actor uuid,p_request uuid,p_language text,p_category text,p_model text,p_max_output integer,p_limit integer) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE d date := (now() AT TIME ZONE 'Asia/Phnom_Penh')::date; n integer;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 OR p_max_output IS NULL OR p_max_output NOT BETWEEN 1 AND 1200 THEN RAISE EXCEPTION 'AIC_INVALID_BUDGET'; END IF;
 INSERT INTO public.shadow_ai_content_budget(day) VALUES(d) ON CONFLICT DO NOTHING;
 SELECT requests INTO n FROM public.shadow_ai_content_budget WHERE day=d FOR UPDATE;
 IF n>=p_limit OR EXISTS(SELECT 1 FROM public.shadow_ai_content_usage WHERE request_id=p_request) THEN RETURN jsonb_build_object('allowed',false); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.shadow_ai_content_categories WHERE id=p_category AND active) THEN RETURN jsonb_build_object('allowed',false); END IF;
 INSERT INTO public.shadow_ai_content_usage(request_id,actor,language,category_id,model,max_output_tokens,day) VALUES(p_request,p_actor,p_language,p_category,p_model,p_max_output,d) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN jsonb_build_object('allowed',false); END IF;
 UPDATE public.shadow_ai_content_budget SET requests=requests+1 WHERE day=d;
 RETURN jsonb_build_object('allowed',true);
END; $$;
CREATE FUNCTION public.shadow_aic_budget_finish_v1(p_request uuid,p_outcome text,p_input integer,p_output integer) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
BEGIN
 IF p_outcome IS NULL OR p_outcome NOT IN ('ok','error') THEN RAISE EXCEPTION 'AIC_INVALID_OUTCOME'; END IF;
 UPDATE public.shadow_ai_content_usage SET outcome=p_outcome,input_tokens=p_input,output_tokens=p_output,finished_at=now() WHERE request_id=p_request AND outcome='reserved';
 IF FOUND THEN RETURN jsonb_build_object('ok',true); END IF;
 RETURN jsonb_build_object('ok',EXISTS(SELECT 1 FROM public.shadow_ai_content_usage WHERE request_id=p_request AND outcome=p_outcome AND input_tokens IS NOT DISTINCT FROM p_input AND output_tokens IS NOT DISTINCT FROM p_output));
END; $$;
REVOKE ALL ON FUNCTION public.shadow_aic_budget_reserve_v1(uuid,uuid,text,text,text,integer,integer),public.shadow_aic_budget_finish_v1(uuid,text,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aic_budget_reserve_v1(uuid,uuid,text,text,text,integer,integer),public.shadow_aic_budget_finish_v1(uuid,text,integer,integer) TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.shadow_ai_content_budget,public.shadow_ai_content_usage TO service_role;
COMMIT;
