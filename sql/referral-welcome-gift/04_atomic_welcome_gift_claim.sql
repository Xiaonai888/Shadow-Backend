-- Install only. Call through the existing authenticated Mail controller AFTER wiring.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_welcome_gift_claim_v1(p_user_id uuid,p_mail_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
  g public.shadow_referral_welcome_gifts_v1%ROWTYPE;
  m public.reader_mails%ROWTYPE;
  w public.user_wallets%ROWTYPE;
  v_history uuid;
  v_now timestamptz;
  v_replayed boolean;
BEGIN
  IF p_user_id IS NULL OR p_mail_id IS NULL THEN RAISE EXCEPTION 'REFERRAL_WELCOME_GIFT_NOT_FOUND'; END IF;
  -- All claim requests serialize on the same durable entitlement row.
  SELECT * INTO g FROM public.shadow_referral_welcome_gifts_v1
    WHERE user_id=p_user_id AND mail_id=p_mail_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WELCOME_GIFT_NOT_FOUND'; END IF;
  SELECT * INTO m FROM public.reader_mails WHERE id=p_mail_id AND user_id=p_user_id
    AND reference_id='referral_welcome_gift_v1' FOR UPDATE;
  IF NOT FOUND OR m.mail_type IS DISTINCT FROM 'reward' OR m.action_type IS DISTINCT FROM 'claim'
    OR m.sender_type IS DISTINCT FROM 'system' THEN RAISE EXCEPTION 'REFERRAL_WELCOME_GIFT_NOT_FOUND'; END IF;
  v_replayed := g.claimed_at IS NOT NULL;
  IF v_replayed THEN
    IF m.claimed_at IS DISTINCT FROM g.claimed_at THEN RAISE EXCEPTION 'REFERRAL_WELCOME_GIFT_STATE_MISMATCH'; END IF;
    SELECT * INTO STRICT w FROM public.user_wallets WHERE user_id=p_user_id;
  ELSE
    IF m.deleted_at IS NOT NULL OR m.claimed_at IS NOT NULL THEN RAISE EXCEPTION 'REFERRAL_WELCOME_GIFT_STATE_MISMATCH'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.shadow_referral_links_v1 WHERE reader_id=p_user_id)
      THEN RAISE EXCEPTION 'REFERRAL_WELCOME_GIFT_NOT_FOUND'; END IF;
    INSERT INTO public.user_wallets(user_id) VALUES(p_user_id) ON CONFLICT(user_id) DO NOTHING;
    SELECT * INTO STRICT w FROM public.user_wallets WHERE user_id=p_user_id FOR UPDATE;
    IF w.gem_balance IS NULL OR w.voucher_balance IS NULL OR w.gem_balance<0 OR w.voucher_balance<0
      OR w.gem_balance::bigint+20000>2147483647 OR w.voucher_balance::bigint+100>2147483647
      THEN RAISE EXCEPTION 'REFERRAL_WELCOME_GIFT_WALLET_LIMIT'; END IF;
    v_now := clock_timestamp();
    UPDATE public.user_wallets SET gem_balance=gem_balance+20000,
      voucher_balance=voucher_balance+100,updated_at=v_now
      WHERE user_id=p_user_id RETURNING * INTO STRICT w;
    -- Match the existing referral bridge's reward-history contract.
    INSERT INTO public.reader_reward_history(user_id,source_key,source_title,amount_gems,amount_vouchers,metadata)
    VALUES(p_user_id,'referral_welcome_gift_v1:'||p_mail_id::text,'Referral welcome gift',20000,100,
      jsonb_build_object('source','referral_welcome_gift_v1','mail_id',p_mail_id)) RETURNING id INTO STRICT v_history;
    UPDATE public.shadow_referral_welcome_gifts_v1 SET claimed_at=v_now,reward_history_id=v_history WHERE user_id=p_user_id;
    UPDATE public.reader_mails SET claimed_at=v_now,is_read=true,read_at=COALESCE(read_at,v_now)
      WHERE id=p_mail_id AND user_id=p_user_id RETURNING * INTO STRICT m;
  END IF;
  RETURN jsonb_build_object('ok',true,'already_claimed',v_replayed,'coins',20000,'vouchers',100,
    'mail',to_jsonb(m)-'deleted_at',
    'wallet',jsonb_build_object('user_id',w.user_id,'diamond_balance',w.diamond_balance,
      'gem_balance',w.gem_balance,'voucher_balance',w.voucher_balance,'updated_at',w.updated_at));
END $$;
REVOKE ALL ON FUNCTION public.shadow_referral_welcome_gift_claim_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_welcome_gift_claim_v1(uuid,uuid) TO service_role;
COMMIT;
