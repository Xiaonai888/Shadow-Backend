BEGIN;
ALTER TABLE public.shadow_ai_content_library ADD COLUMN IF NOT EXISTS keep_forever boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS shadow_aic_retention_due_idx ON public.shadow_ai_content_library(published_at,id) WHERE status='PUBLISHED' AND NOT keep_forever;
CREATE OR REPLACE FUNCTION public.shadow_aic_archive_expired_v1(p_limit integer DEFAULT 50)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE n integer;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'AIC_INVALID_LIMIT' USING ERRCODE='22023'; END IF;
 WITH due AS (SELECT id FROM public.shadow_ai_content_library WHERE status='PUBLISHED' AND NOT keep_forever AND published_at<=now()-interval '30 days' AND revision<2147483647 ORDER BY published_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED)
 UPDATE public.shadow_ai_content_library l SET status='ARCHIVED',revision=l.revision+1,updated_at=now() FROM due WHERE l.id=due.id;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.shadow_aic_archive_expired_v1(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aic_archive_expired_v1(integer) TO service_role;
-- Preserve all media references and history. Physical deletion requires a separate cross-system reference guard.
COMMIT;
