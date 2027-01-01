BEGIN;
ALTER TABLE public.shadow_ai_content_post_jobs ADD COLUMN IF NOT EXISTS attempt_id uuid, ADD COLUMN IF NOT EXISTS connection_id uuid, ADD COLUMN IF NOT EXISTS provider_id text, ADD COLUMN IF NOT EXISTS publish_outcome text;
-- UNKNOWN remains PUBLISHING, never eligible for automatic retry. Manual reconciliation is a later batch.
CREATE OR REPLACE FUNCTION public.shadow_aic_publish_claim_v1() RETURNS TABLE(id uuid,attempt_id uuid,connection_id uuid,language text,image_key text,message text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j public.shadow_ai_content_post_jobs%ROWTYPE; l public.shadow_ai_content_library%ROWTYPE; c uuid; a uuid:=gen_random_uuid();
BEGIN
 SELECT p.* INTO j FROM public.shadow_ai_content_post_jobs p JOIN public.shadow_ai_content_settings s ON s.language=p.language AND s.category_id=p.category_id JOIN public.shadow_ai_content_categories k ON k.id=p.category_id JOIN public.shadow_ai_content_library b ON b.id=p.content_id WHERE p.status='RESERVED' AND p.slot_at<=now() AND p.slot_at>=now()-interval '20 minutes' AND s.auto_post_enabled AND k.active AND b.status='READY' AND b.image_key IS NULL AND b.revision<2147483647 ORDER BY p.created_at,p.id LIMIT 1 FOR UPDATE OF p,s,b SKIP LOCKED;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT d.connection_id INTO c FROM public.shadow_ai_content_destinations d JOIN public.social_media_connections f ON f.id=d.connection_id WHERE d.language=j.language AND d.category_id=j.category_id AND f.owner_type='admin' AND f.owner_id='shadow' AND f.platform='facebook' AND f.promotion_language=j.language AND f.status='connected' AND (f.token_expires_at IS NULL OR f.token_expires_at>now()) FOR UPDATE OF d;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE public.shadow_ai_content_library b SET status='PUBLISHING',revision=b.revision+1,updated_at=now() WHERE b.id=j.content_id RETURNING b.* INTO l;
 UPDATE public.shadow_ai_content_post_jobs p SET status='PUBLISHING',attempt_id=a,connection_id=c,updated_at=now() WHERE p.id=j.id;
 RETURN QUERY SELECT j.id,a,c,j.language,l.image_key,concat_ws(E'\n\n',nullif(btrim(l.title),''),nullif(btrim(l.caption),''),nullif(btrim(l.body),''));
END $$;
CREATE OR REPLACE FUNCTION public.shadow_aic_publish_finish_v1(p_id uuid,p_attempt uuid,p_outcome text,p_provider_id text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j public.shadow_ai_content_post_jobs%ROWTYPE;
BEGIN
 IF p_outcome IS NULL OR p_outcome NOT IN ('PUBLISHED','FAILED','UNKNOWN') OR (p_outcome='PUBLISHED' AND (p_provider_id IS NULL OR p_provider_id !~ '^[0-9]+(_[0-9]+)?$' OR length(p_provider_id)>100)) OR (p_outcome<>'PUBLISHED' AND p_provider_id IS NOT NULL) THEN RETURN false; END IF;
 SELECT p.* INTO j FROM public.shadow_ai_content_post_jobs p WHERE p.id=p_id AND p.attempt_id=p_attempt AND p.status='PUBLISHING' AND p.publish_outcome IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_outcome<>'UNKNOWN' THEN
 UPDATE public.shadow_ai_content_library b SET status=p_outcome,published_at=CASE WHEN p_outcome='PUBLISHED' THEN now() ELSE NULL END,updated_at=now() WHERE b.id=j.content_id AND b.status='PUBLISHING';
 IF NOT FOUND THEN RETURN false; END IF;
 END IF;
 UPDATE public.shadow_ai_content_post_jobs p SET status=CASE WHEN p_outcome='UNKNOWN' THEN 'PUBLISHING' ELSE p_outcome END,publish_outcome=p_outcome,provider_id=p_provider_id,updated_at=now() WHERE p.id=j.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.shadow_aic_publish_claim_v1() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.shadow_aic_publish_finish_v1(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aic_publish_claim_v1() TO service_role;
GRANT EXECUTE ON FUNCTION public.shadow_aic_publish_finish_v1(uuid,uuid,text,text) TO service_role;
COMMIT;
