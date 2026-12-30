BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_ai_content_media (
 object_key text PRIMARY KEY,
 actor_id uuid NOT NULL,
 content_id uuid NOT NULL REFERENCES public.shadow_ai_content_library(id) ON DELETE RESTRICT,
 bytes integer NOT NULL CHECK(bytes BETWEEN 1 AND 10485760),
 mime text NOT NULL CHECK(mime IN ('image/jpeg','image/png','image/webp')),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.shadow_ai_content_media ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_ai_content_media FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.shadow_ai_content_media TO service_role;
CREATE INDEX IF NOT EXISTS shadow_aic_image_ref_idx ON public.shadow_ai_content_library(image_key) WHERE image_key IS NOT NULL;
CREATE OR REPLACE FUNCTION public.shadow_aic_attach_media_v1(p_actor uuid,p_id uuid,p_revision integer,p_key text,p_bytes integer,p_mime text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE r public.shadow_ai_content_library%ROWTYPE; m public.shadow_ai_content_media%ROWTYPE;
BEGIN
 IF p_actor IS NULL OR p_id IS NULL OR p_revision IS NULL OR p_key IS NULL OR p_bytes IS NULL OR p_mime IS NULL OR p_bytes NOT BETWEEN 1 AND 10485760 OR p_key !~ ('^admin-ai-content/'||p_actor::text||'/[0-9a-f-]{36}\.(jpg|png|webp)$') OR NOT ((p_key LIKE '%.jpg' AND p_mime='image/jpeg') OR (p_key LIKE '%.png' AND p_mime='image/png') OR (p_key LIKE '%.webp' AND p_mime='image/webp')) THEN RAISE EXCEPTION 'AIC_INVALID_MEDIA' USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM public.shadow_ai_content_library WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR r.revision<>p_revision OR r.revision=2147483647 OR r.status NOT IN ('DRAFT','READY','FAILED','PUBLISHED') THEN RETURN jsonb_build_object('ok',false); END IF;
 INSERT INTO public.shadow_ai_content_media(object_key,actor_id,content_id,bytes,mime) VALUES(p_key,p_actor,p_id,p_bytes,p_mime) ON CONFLICT(object_key) DO NOTHING;
 SELECT * INTO m FROM public.shadow_ai_content_media WHERE object_key=p_key;
 IF m.actor_id<>p_actor OR m.content_id<>p_id OR m.bytes<>p_bytes OR m.mime<>p_mime THEN RETURN jsonb_build_object('ok',false); END IF;
 UPDATE public.shadow_ai_content_library SET image_key=p_key,revision=revision+1,updated_at=now() WHERE id=p_id RETURNING * INTO r;
 RETURN jsonb_build_object('ok',true,'item',to_jsonb(r));
END $$;
REVOKE ALL ON FUNCTION public.shadow_aic_attach_media_v1(uuid,uuid,integer,text,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aic_attach_media_v1(uuid,uuid,integer,text,integer,text) TO service_role;
-- No object deletion: retain old media until cross-reference cleanup is implemented.
COMMIT;
