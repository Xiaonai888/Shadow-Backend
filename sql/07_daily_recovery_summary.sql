BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $$ BEGIN
 IF to_regclass('public.episode_view_recovery_queue') IS NULL OR to_regclass('public.episode_view_integrity_daily_reports') IS NULL THEN RAISE EXCEPTION 'STAGE4_REQUIRED'; END IF;
 IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname='episode_view_integrity_receipts_daily_v1' AND active AND command LIKE '%reconcile_episode_view_recovery_v1%') THEN RAISE EXCEPTION 'EXISTING_RECOVERY_JOB_REQUIRED'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.attach_episode_view_recovery_summary_v1() RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE d date := (now() AT TIME ZONE 'Asia/Phnom_Penh')::date-1; payload jsonb;
BEGIN
 IF NOT pg_catalog.pg_try_advisory_xact_lock(712553809) THEN RETURN; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.episode_view_integrity_daily_reports WHERE report_day=d AND NOT (report ? 'recovery_summary')) THEN RETURN; END IF;
 WITH pending AS MATERIALIZED (SELECT 1 FROM public.episode_view_recovery_queue WHERE state='pending' ORDER BY received_at LIMIT 101),
 checked AS MATERIALIZED (SELECT state FROM public.episode_view_recovery_queue WHERE state<>'pending' AND checked_at >= (d+1)::timestamp AT TIME ZONE 'Asia/Phnom_Penh' ORDER BY checked_at LIMIT 101)
 SELECT jsonb_build_object('pending_sample',(SELECT least(count(*),100) FROM pending),'pending_capped',(SELECT count(*)>100 FROM pending),'checked_sample',count(*),'checked_capped',count(*)>100,'receipt_confirmed',count(*) FILTER(WHERE state='receipt_confirmed'),'unknown',count(*) FILTER(WHERE state='unknown'),'conflict',count(*) FILTER(WHERE state='conflict'),'automatic_replay',false,'scope','daily_reconciliation_sample') INTO payload FROM checked;
 UPDATE public.episode_view_integrity_daily_reports SET report=report || jsonb_build_object('recovery_summary',payload) WHERE report_day=d;
END $$;
REVOKE ALL ON FUNCTION public.attach_episode_view_recovery_summary_v1() FROM PUBLIC,anon,authenticated,service_role;
DO $$ DECLARE s text; c text; BEGIN
 SELECT schedule,command INTO STRICT s,c FROM cron.job WHERE jobname='episode_view_integrity_receipts_daily_v1';
 IF c NOT LIKE '%attach_episode_view_recovery_summary_v1%' THEN
 IF c <> 'SELECT public.reconcile_episode_view_recovery_v1(); SELECT public.build_episode_view_integrity_report_v1(); SELECT public.prune_episode_view_integrity_receipts_v1(5000);' THEN RAISE EXCEPTION 'SCHEDULER_COMMAND_CHANGED'; END IF;
 PERFORM cron.schedule('episode_view_integrity_receipts_daily_v1',s,'SELECT public.reconcile_episode_view_recovery_v1(); SELECT public.build_episode_view_integrity_report_v1(); SELECT public.attach_episode_view_recovery_summary_v1(); SELECT public.prune_episode_view_integrity_receipts_v1(5000);');
 END IF;
END $$;
COMMIT;
SELECT 'STAGE6A_REPORT_READY' AS status;
