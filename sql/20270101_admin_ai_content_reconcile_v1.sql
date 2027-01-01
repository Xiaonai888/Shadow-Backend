BEGIN;
-- Explicit operator confirmation only. No provider request or retry.
CREATE OR REPLACE FUNCTION public.shadow_aic_reconcile_v1(p_id uuid,p_outcome text,p_provider_id text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j public.shadow_ai_content_post_jobs%ROWTYPE;
BEGIN
 IF p_outcome IS NULL OR p_outcome NOT IN ('PUBLISHED','FAILED') OR (p_outcome='PUBLISHED' AND (p_provider_id IS NULL OR length(p_provider_id)>100 OR p_provider_id !~ '^[0-9]+(_[0-9]+)?$')) OR (p_outcome='FAILED' AND p_provider_id IS NOT NULL) THEN RETURN false; END IF;
 SELECT * INTO j FROM public.shadow_ai_content_post_jobs WHERE id=p_id AND status='PUBLISHING' AND publish_outcome='UNKNOWN' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.shadow_ai_content_library SET status=p_outcome,published_at=CASE WHEN p_outcome='PUBLISHED' THEN now() ELSE NULL END,updated_at=now() WHERE id=j.content_id AND status='PUBLISHING';
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE public.shadow_ai_content_post_jobs SET status=p_outcome,publish_outcome=p_outcome,provider_id=p_provider_id,updated_at=now() WHERE id=j.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.shadow_aic_reconcile_v1(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aic_reconcile_v1(uuid,text,text) TO service_role;
COMMIT;
