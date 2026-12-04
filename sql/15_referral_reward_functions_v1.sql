-- Internal, disabled by default. Proposed reward amounts are not approved policy.
-- Trusted integration must verify canonical account creation time, verification,
-- distinct real paid unlocks, funding and fraud checks, and apply each returned
-- grant to the existing coins/vouchers system in this SAME transaction.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_reward_policy_v1 (
 id smallint PRIMARY KEY CHECK(id=1), enabled boolean NOT NULL DEFAULT false,
 min_account_days integer NOT NULL DEFAULT 7 CHECK(min_account_days BETWEEN 0 AND 365),
 min_paid_unlocks integer NOT NULL DEFAULT 3 CHECK(min_paid_unlocks BETWEEN 1 AND 100),
 reader_coins bigint NOT NULL DEFAULT 1000 CHECK(reader_coins BETWEEN 0 AND 1000000000),
 reader_vouchers bigint NOT NULL DEFAULT 10 CHECK(reader_vouchers BETWEEN 0 AND 1000000),
 milestone_coins bigint NOT NULL DEFAULT 10000 CHECK(milestone_coins BETWEEN 0 AND 1000000000),
 milestone_vouchers bigint NOT NULL DEFAULT 100 CHECK(milestone_vouchers BETWEEN 0 AND 1000000),
 CHECK(reader_coins>0 OR reader_vouchers>0), CHECK(milestone_coins>0 OR milestone_vouchers>0)
);
INSERT INTO public.shadow_referral_reward_policy_v1(id) VALUES(1) ON CONFLICT(id) DO NOTHING;
ALTER TABLE public.shadow_referral_reward_policy_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_reward_policy_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_referral_reward_policy_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.shadow_referral_reward_policy_v1 TO service_role;
CREATE OR REPLACE FUNCTION public.shadow_referral_qualify_reader_v1(
 p_reader uuid,p_account_created_at timestamptz,p_verified_and_risk_cleared boolean)
RETURNS SETOF public.shadow_referral_reward_grants_v1
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE l public.shadow_referral_links_v1%ROWTYPE;
 cfg public.shadow_referral_reward_policy_v1%ROWTYPE;
 g public.shadow_referral_reward_grants_v1%ROWTYPE;
 v_count integer; v_slot integer; v_now timestamptz;
BEGIN
 PERFORM public.shadow_referral_require_enabled_v1();
 SELECT * INTO STRICT cfg FROM public.shadow_referral_reward_policy_v1 WHERE id=1 FOR SHARE;
 IF NOT cfg.enabled THEN RETURN; END IF;
 IF p_reader IS NULL OR p_account_created_at IS NULL OR p_verified_and_risk_cleared IS DISTINCT FROM true THEN RETURN; END IF;
 SELECT * INTO l FROM public.shadow_referral_links_v1 WHERE reader_id=p_reader;
 IF NOT FOUND THEN RETURN; END IF;
 -- Serialize qualification slots for one referrer. Compatible with FK key-share locks.
 PERFORM 1 FROM public.shadow_referral_codes_v1 WHERE user_id=l.referrer_id FOR NO KEY UPDATE;
 v_now:=clock_timestamp();
 IF NOT (l.linked_at<=v_now AND v_now<l.expires_at) OR p_account_created_at>l.linked_at
 OR p_account_created_at>v_now-make_interval(days=>cfg.min_account_days) THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM public.shadow_referral_qualified_readers_v1 WHERE reader_id=p_reader) THEN RETURN; END IF;
 -- Count canonical commission events without any recorded refund. Source adapter
 -- must ensure these are distinct eligible paid episodes, not repeated attempts.
 SELECT count(*) INTO v_count FROM (
  SELECT c.id FROM public.shadow_referral_commissions_v1 c
  WHERE c.reader_id=p_reader AND c.unlocked_at>=l.linked_at AND c.unlocked_at<l.expires_at
    AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_commission_reversals_v1 r WHERE r.commission_id=c.id)
  LIMIT cfg.min_paid_unlocks
 ) q;
 IF v_count<cfg.min_paid_unlocks THEN RETURN; END IF;
 INSERT INTO public.shadow_referral_qualified_readers_v1(reader_id,qualification_key,qualified_at)
 VALUES(p_reader,'referral-qualified:'||p_reader::text,v_now);
 SELECT count(*)+1 INTO v_slot FROM public.shadow_referral_reward_grants_v1
 WHERE referrer_id=l.referrer_id AND reward_kind='reader';
 IF v_slot>10 THEN RETURN; END IF;
 INSERT INTO public.shadow_referral_reward_grants_v1(referrer_id,reader_id,reward_kind,reward_slot,coins,vouchers)
 VALUES(l.referrer_id,p_reader,'reader',v_slot,cfg.reader_coins,cfg.reader_vouchers) RETURNING * INTO g;
 RETURN NEXT g;
 IF v_slot=10 THEN
  INSERT INTO public.shadow_referral_reward_grants_v1(referrer_id,reader_id,reward_kind,reward_slot,coins,vouchers)
  VALUES(l.referrer_id,NULL,'milestone',10,cfg.milestone_coins,cfg.milestone_vouchers) RETURNING * INTO g;
  RETURN NEXT g;
 END IF;
 RETURN;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_qualify_reader_v1(uuid,timestamptz,boolean) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.shadow_referral_qualify_reader_v1(uuid,timestamptz,boolean) IS 'Internal only: returned rows are NEW grants; credit real wallet with grant IDs within same transaction or roll back. Refund after a reward needs review/recovery policy before launch.';
COMMIT;
