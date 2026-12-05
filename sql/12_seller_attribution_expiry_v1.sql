-- Batch 03 / 12. Bounded internal expiry maintenance, not a cron or GET hook.
-- No history deletion. Expiry is checked inline even without maintenance.
-- SKIP LOCKED avoids waiting for concurrent click/interest/settlement rows.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_expire_attributions_v1(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_now timestamptz:=clock_timestamp(); v_limit integer:=least(500,greatest(1,coalesce(p_limit,100))); v_count integer;
BEGIN
 WITH due AS (
  SELECT id FROM public.shadow_seller_attributions_v1
  WHERE state IN ('clicked','interested','active') AND expires_at<=v_now
  ORDER BY expires_at,id LIMIT v_limit FOR UPDATE SKIP LOCKED
 )
 UPDATE public.shadow_seller_attributions_v1 a SET state='expired',closed_at=v_now,updated_at=greatest(a.updated_at,v_now)
 FROM due WHERE a.id=due.id AND a.state IN ('clicked','interested','active') AND a.expires_at<=v_now;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_expire_attributions_v1(integer) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
