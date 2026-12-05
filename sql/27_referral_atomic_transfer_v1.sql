-- Atomic transfer wrapper, NOT a public RPC. The legacy credit bridge must
-- credit the SAME user and record referral-origin provenance with the stable key.
-- Required future signature: public.shadow_referral_credit_reader_wallet_bridge_v1(uuid,text,numeric) RETURNS boolean.
-- The bridge MUST return true only when the credit was persisted once; errors rollback both sides.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_transfer_atomic_v1(p_user uuid,p_request_key text,p_diamonds numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_new boolean; v_available numeric;
BEGIN
 IF to_regprocedure('public.shadow_referral_credit_reader_wallet_bridge_v1(uuid,text,numeric)') IS NULL THEN
  RAISE EXCEPTION 'REFERRAL_TRANSFER_BRIDGE_NOT_READY';
 END IF;
 v_new:=public.shadow_referral_transfer_debit_v1(p_user,p_request_key,p_diamonds);
 IF v_new THEN
  IF public.shadow_referral_credit_reader_wallet_bridge_v1(p_user,p_request_key,p_diamonds) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'REFERRAL_READER_CREDIT_FAILED';
  END IF;
 END IF;
 SELECT balance_diamonds-reserved_diamonds INTO STRICT v_available FROM public.shadow_referral_wallets_v1 WHERE user_id=p_user;
 RETURN jsonb_build_object('ok',true,'diamonds',p_diamonds,'requestKey',p_request_key,'replayed',NOT v_new,'available_diamonds',v_available);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_transfer_atomic_v1(uuid,text,numeric) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
