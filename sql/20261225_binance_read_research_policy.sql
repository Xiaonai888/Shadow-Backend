BEGIN;
CREATE FUNCTION public.binance_bot_read_research_policy(p_account uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT p.policy || jsonb_build_object('accountId',p_account::text,
 'controlsAt',floor(extract(epoch FROM statement_timestamp())*1000)::bigint,
 'researchOnly',true,'executionAllowed',false)
 FROM public.binance_bot_research_policy p
 JOIN public.binance_bot_active_account x ON x.account_id=p.account_id AND x.singleton=true
 JOIN public.binance_bot_accounts a ON a.id=p.account_id AND a.connected=true AND a.credentials IS NOT NULL
 JOIN public.binance_bot_demo_control c ON c.account_id=p.account_id AND c.enabled=true AND c.max_daily_loss>0
 WHERE p.account_id=p_account AND p.approved=true
 AND p.policy->>'accountId'=p_account::text
 AND p.policy->'researchOnly'='true'::jsonb AND p.policy->'executionAllowed'='false'::jsonb
 AND p.policy#>>'{batch,controls,mode}'='SPOT_DEMO'
 AND p.policy#>'{batch,controls,manualStop}'='false'::jsonb
 AND p.policy#>'{batch,controls,entriesPaused}'='false'::jsonb
 AND p.policy#>'{batch,controls,pendingOrder}'='false'::jsonb
 AND p.policy#>'{batch,controls,accountSwitchPending}'='false'::jsonb
 AND NOT EXISTS (SELECT 1 FROM public.binance_bot_order_reservations r WHERE r.state IN ('RESERVED','UNKNOWN'));
$$;
REVOKE ALL ON FUNCTION public.binance_bot_read_research_policy(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.binance_bot_read_research_policy(uuid) TO service_role;
COMMIT;
