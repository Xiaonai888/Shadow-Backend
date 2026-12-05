-- Same transaction as shadow_referral_qualify_atomic_v1. Existing reading-event
-- rewards credit gem_balance/voucher_balance and insert reader_reward_history.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_credit_reward_wallet_bridge_v1(p_user uuid,p_grant uuid,p_coins bigint,p_vouchers bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE g public.shadow_referral_reward_grants_v1%ROWTYPE;
 r public.shadow_referral_legacy_credit_receipts_v1%ROWTYPE;
 w public.user_wallets%ROWTYPE;
 v_history uuid;
BEGIN
 PERFORM public.shadow_referral_require_enabled_v1();
 IF NOT EXISTS(SELECT 1 FROM public.shadow_referral_reward_policy_v1 WHERE id=1 AND enabled) THEN RAISE EXCEPTION 'REFERRAL_REWARDS_DISABLED'; END IF;
 IF p_user IS NULL OR p_grant IS NULL OR p_coins IS NULL OR p_vouchers IS NULL OR p_coins<0 OR p_vouchers<0
 OR (p_coins=0 AND p_vouchers=0) OR p_coins>2147483647 OR p_vouchers>2147483647 THEN RAISE EXCEPTION 'REFERRAL_LEGACY_REWARD_INVALID'; END IF;
 SELECT * INTO g FROM public.shadow_referral_reward_grants_v1 WHERE id=p_grant FOR UPDATE;
 IF NOT FOUND OR g.referrer_id<>p_user OR g.coins<>p_coins OR g.vouchers<>p_vouchers THEN RAISE EXCEPTION 'REFERRAL_REWARD_GRANT_REQUIRED'; END IF;
 SELECT * INTO r FROM public.shadow_referral_legacy_credit_receipts_v1 WHERE user_id=p_user AND credit_kind='reward' AND source_key=p_grant::text;
 IF FOUND THEN
  IF r.coins<>p_coins OR r.vouchers<>p_vouchers THEN RAISE EXCEPTION 'REFERRAL_LEGACY_REWARD_REPLAY_MISMATCH'; END IF;
  RETURN true;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user) THEN RAISE EXCEPTION 'REFERRAL_LEGACY_USER_NOT_FOUND'; END IF;
 INSERT INTO public.user_wallets(user_id) VALUES(p_user) ON CONFLICT(user_id) DO NOTHING;
 SELECT * INTO STRICT w FROM public.user_wallets WHERE user_id=p_user FOR UPDATE;
 IF w.gem_balance::bigint+p_coins>2147483647 OR w.voucher_balance::bigint+p_vouchers>2147483647 THEN RAISE EXCEPTION 'REFERRAL_LEGACY_WALLET_LIMIT'; END IF;
 UPDATE public.user_wallets SET gem_balance=gem_balance+p_coins::integer,voucher_balance=voucher_balance+p_vouchers::integer,updated_at=clock_timestamp()
 WHERE user_id=p_user RETURNING * INTO STRICT w;
 INSERT INTO public.reader_reward_history(user_id,source_key,source_title,amount_gems,amount_vouchers,metadata)
 VALUES(p_user,'referral:'||p_grant::text,CASE WHEN g.reward_kind='milestone' THEN 'Referral milestone reward' ELSE 'Referral reader reward' END,
 p_coins::integer,p_vouchers::integer,jsonb_build_object('source','referral','grant_id',p_grant,'reward_kind',g.reward_kind,'reward_slot',g.reward_slot)) RETURNING id INTO v_history;
 INSERT INTO public.shadow_referral_legacy_credit_receipts_v1(user_id,credit_kind,source_key,coins,vouchers,diamond_balance_after,coin_balance_after,voucher_balance_after,reward_history_id)
 VALUES(p_user,'reward',p_grant::text,p_coins,p_vouchers,w.diamond_balance,w.gem_balance,w.voucher_balance,v_history);
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_credit_reward_wallet_bridge_v1(uuid,uuid,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
