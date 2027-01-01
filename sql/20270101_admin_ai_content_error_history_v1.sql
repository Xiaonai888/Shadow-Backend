BEGIN;
ALTER TABLE public.shadow_ai_content_post_jobs ADD COLUMN IF NOT EXISTS error_code text;
CREATE OR REPLACE FUNCTION public.shadow_aic_publish_finish_v2(p_id uuid,p_attempt uuid,p_outcome text,p_provider_id text,p_error_code text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_error_code IS NOT NULL AND p_error_code NOT IN ('AIC_PUBLISH_DISABLED','AIC_TEXT_ONLY','AIC_CREDENTIALS','AIC_PROVIDER_RESPONSE','AIC_PROVIDER_UNCERTAIN','AIC_INVALID_PROVIDER_ID') THEN RETURN false; END IF;
 IF p_outcome='PUBLISHED' AND p_error_code IS NOT NULL THEN RETURN false; END IF;
 IF public.shadow_aic_publish_finish_v1(p_id,p_attempt,p_outcome,p_provider_id) IS DISTINCT FROM true THEN RETURN false; END IF;
 UPDATE public.shadow_ai_content_post_jobs SET error_code=p_error_code WHERE id=p_id AND attempt_id=p_attempt;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.shadow_aic_publish_finish_v2(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aic_publish_finish_v2(uuid,uuid,text,text,text) TO service_role;
COMMIT;
