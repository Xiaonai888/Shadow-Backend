BEGIN;
-- Never retry a possibly accepted provider request. Expired reservations are cancelled.
CREATE INDEX IF NOT EXISTS shadow_aic_recovery_idx ON public.shadow_ai_content_post_jobs(updated_at,id) WHERE status='PUBLISHING' AND publish_outcome IS NULL;
CREATE OR REPLACE FUNCTION public.shadow_aic_recover_v1() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer;
BEGIN
 WITH picked AS (SELECT id FROM public.shadow_ai_content_post_jobs WHERE (status='PUBLISHING' AND publish_outcome IS NULL AND updated_at<now()-interval '15 minutes') OR (status='RESERVED' AND slot_at<now()-interval '20 minutes') ORDER BY updated_at,id LIMIT 20 FOR UPDATE SKIP LOCKED)
 UPDATE public.shadow_ai_content_post_jobs p SET status=CASE WHEN p.status='RESERVED' THEN 'CANCELLED' ELSE p.status END,publish_outcome=CASE WHEN p.status='PUBLISHING' THEN 'UNKNOWN' ELSE p.publish_outcome END,updated_at=now() FROM picked WHERE p.id=picked.id;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.shadow_aic_recover_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aic_recover_v1() TO service_role;
COMMIT;
