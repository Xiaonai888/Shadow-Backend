BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $$ BEGIN
 IF to_regclass('public.episode_view_integrity_receipts') IS NULL OR to_regprocedure('public.build_episode_view_integrity_report_v1()') IS NULL THEN RAISE EXCEPTION 'STAGE4A_REQUIRED'; END IF;
 IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname='episode_view_integrity_receipts_daily_v1' AND active) THEN RAISE EXCEPTION 'EXISTING_JOB_REQUIRED'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.episode_view_recovery_queue (
 user_id uuid NOT NULL, event_id uuid NOT NULL, story_id uuid NOT NULL, episode_id uuid NOT NULL,
 mode text NOT NULL CHECK(mode IN ('fast','qualified')),
 received_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','receipt_confirmed','unknown','conflict')),
 checked_at timestamptz, result jsonb,
 PRIMARY KEY(user_id,event_id)
);
CREATE INDEX IF NOT EXISTS episode_view_recovery_pending_idx ON public.episode_view_recovery_queue(received_at) WHERE state='pending';
CREATE INDEX IF NOT EXISTS episode_view_recovery_checked_idx ON public.episode_view_recovery_queue(checked_at) WHERE state<>'pending';
ALTER TABLE public.episode_view_recovery_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.episode_view_recovery_queue FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.episode_view_recovery_queue TO service_role;
CREATE OR REPLACE FUNCTION public.enqueue_episode_view_recovery_v1(p_user_id uuid,p_event_id uuid,p_story_id uuid,p_episode_id uuid,p_mode text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 INSERT INTO public.episode_view_recovery_queue(user_id,event_id,story_id,episode_id,mode)
 VALUES(p_user_id,p_event_id,p_story_id,p_episode_id,p_mode) ON CONFLICT(user_id,event_id) DO NOTHING;
$$;
REVOKE ALL ON FUNCTION public.enqueue_episode_view_recovery_v1(uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_episode_view_recovery_v1(uuid,uuid,uuid,uuid,text) TO service_role;
CREATE OR REPLACE FUNCTION public.reconcile_episode_view_recovery_v1() RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NOT pg_catalog.pg_try_advisory_xact_lock(712553808) THEN RETURN; END IF;
 WITH batch AS MATERIALIZED (
 SELECT user_id,event_id,story_id,episode_id,mode FROM public.episode_view_recovery_queue
 WHERE state='pending' AND received_at < now()-interval '5 minutes' ORDER BY received_at LIMIT 100 FOR UPDATE SKIP LOCKED
 ), resolved AS (
 SELECT b.user_id,b.event_id,CASE WHEN r.event_id IS NULL THEN 'unknown' WHEN (r.story_id,r.episode_id,r.mode) IS DISTINCT FROM (b.story_id,b.episode_id,b.mode) THEN 'conflict' ELSE 'receipt_confirmed' END AS state,
 CASE WHEN (r.story_id,r.episode_id,r.mode)=(b.story_id,b.episode_id,b.mode) THEN r.result ELSE NULL END AS result
 FROM batch b LEFT JOIN public.episode_view_integrity_receipts r ON r.user_id=b.user_id AND r.event_id=b.event_id
 ) UPDATE public.episode_view_recovery_queue q SET state=r.state,result=r.result,checked_at=now() FROM resolved r WHERE q.user_id=r.user_id AND q.event_id=r.event_id;
 WITH expired AS (SELECT user_id,event_id FROM public.episode_view_recovery_queue WHERE state<>'pending' AND checked_at<now()-interval '90 days' ORDER BY checked_at LIMIT 5000)
 DELETE FROM public.episode_view_recovery_queue q USING expired e WHERE q.user_id=e.user_id AND q.event_id=e.event_id;
END $$;
REVOKE ALL ON FUNCTION public.reconcile_episode_view_recovery_v1() FROM PUBLIC,anon,authenticated,service_role;
DO $$ DECLARE s text; BEGIN
 SELECT schedule INTO STRICT s FROM cron.job WHERE jobname='episode_view_integrity_receipts_daily_v1';
 PERFORM cron.schedule('episode_view_integrity_receipts_daily_v1',s,'SELECT public.reconcile_episode_view_recovery_v1(); SELECT public.build_episode_view_integrity_report_v1(); SELECT public.prune_episode_view_integrity_receipts_v1(5000);');
END $$;
COMMIT;
SELECT 'STAGE4C_QUEUE_READY' AS status;
