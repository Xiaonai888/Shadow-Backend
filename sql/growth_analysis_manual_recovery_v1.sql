BEGIN;
ALTER TABLE public.shadow_growth_job_checkpoint ADD COLUMN IF NOT EXISTS recovery_attempted boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION public.recover_shadow_growth_job_v1(p_day date,p_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF p_day IS DISTINCT FROM (now() AT TIME ZONE 'Asia/Phnom_Penh')::date OR p_token IS NULL THEN
  RAISE EXCEPTION 'INVALID_GROWTH_RECOVERY_DAY';
 END IF;
 UPDATE public.shadow_growth_job_checkpoint SET token=p_token,status='running',started_at=now(),finished_at=NULL,recovery_attempted=true
 WHERE run_day=p_day AND status='failed' AND finished_at IS NOT NULL AND NOT recovery_attempted;
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.recover_shadow_growth_job_v1(date,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.recover_shadow_growth_job_v1(date,uuid) TO service_role;
COMMIT;
