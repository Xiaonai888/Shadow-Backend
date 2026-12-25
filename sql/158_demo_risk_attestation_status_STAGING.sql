BEGIN;
CREATE OR REPLACE FUNCTION public.binance_bot_demo_attestation_status(p_account uuid)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('accountId',p_account,'inventoryMatched',public.binance_bot_demo_inventory_match(p_account),'complete',false,'executionAllowed',false);
$$;
REVOKE ALL ON FUNCTION public.binance_bot_demo_attestation_status(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
