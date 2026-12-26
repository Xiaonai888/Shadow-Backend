BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_demo_recovery_draft_read(p_account uuid,p_id text) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('draft',draft,'executionAllowed',false,'retryAllowed',false,'releaseAllowed',false) FROM public.binance_bot_demo_recovery_draft_journal WHERE account_id=p_account AND id=p_id;
$$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_recovery_draft_read(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
