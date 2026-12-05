-- Atomic wrapper around Batch 04 qualification. Trusted source adapter supplies
-- actual verified account age and risk clearance. Never accept those from HTTP.
-- Required future legacy bridge: public.shadow_referral_credit_reward_wallet_bridge_v1(uuid,uuid,bigint,bigint) RETURNS boolean.
-- Arguments: same referrer ID, unique grant ID, coins, vouchers. Credit BOTH
-- reward types using the existing wallets, idempotency, and one SQL transaction.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_qualify_atomic_v1(p_reader uuid,p_account_created_at timestamptz,p_verified_and_risk_cleared boolean)
RETURNS SETOF public.shadow_referral_reward_grants_v1 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE g public.shadow_referral_reward_grants_v1%ROWTYPE;
BEGIN
 IF to_regprocedure('public.shadow_referral_credit_reward_wallet_bridge_v1(uuid,uuid,bigint,bigint)') IS NULL THEN
  RAISE EXCEPTION 'REFERRAL_REWARD_BRIDGE_NOT_READY';
 END IF;
 FOR g IN SELECT * FROM public.shadow_referral_qualify_reader_v1(p_reader,p_account_created_at,p_verified_and_risk_cleared) LOOP
  IF public.shadow_referral_credit_reward_wallet_bridge_v1(g.referrer_id,g.id,g.coins,g.vouchers) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'REFERRAL_REWARD_CREDIT_FAILED';
  END IF;
  RETURN NEXT g;
 END LOOP;
 RETURN;
END; $$;
-- Review signal only: do not automatically seize coins/vouchers already used.
CREATE OR REPLACE FUNCTION public.shadow_referral_reward_refund_review_v1(p_reader uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.shadow_referral_qualified_readers_v1 q
 JOIN public.shadow_referral_commissions_v1 c ON c.reader_id=q.reader_id
 JOIN public.shadow_referral_commission_reversals_v1 r ON r.commission_id=c.id WHERE q.reader_id=p_reader);
$$;
REVOKE ALL ON FUNCTION public.shadow_referral_qualify_atomic_v1(uuid,timestamptz,boolean),public.shadow_referral_reward_refund_review_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
