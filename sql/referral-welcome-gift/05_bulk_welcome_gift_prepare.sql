-- INSTALL ONLY. Do not invoke this RPC before the Mail controller, retention
-- protection and UI integration are deployed and verified.
-- p_user_id NULL = historical batch, non-NULL = single newly bound reader.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_welcome_gift_issue_v1(p_user_id uuid DEFAULT NULL,p_limit integer DEFAULT 500)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE v_sent bigint;
BEGIN
  IF p_limit IS NULL OR p_limit<1 OR p_limit>500 THEN RAISE EXCEPTION 'REFERRAL_WELCOME_GIFT_INVALID_LIMIT'; END IF;
  -- Refuse to guess about legacy welcome mails that lack a matching receipt.
  IF EXISTS (SELECT 1 FROM public.reader_mails m
    WHERE m.reference_id='referral_welcome_gift_v1' AND (p_user_id IS NULL OR m.user_id=p_user_id)
      AND NOT EXISTS (SELECT 1 FROM public.shadow_referral_welcome_gifts_v1 g WHERE g.user_id=m.user_id AND g.mail_id=m.id))
    THEN RAISE EXCEPTION 'REFERRAL_WELCOME_GIFT_RECONCILIATION_REQUIRED'; END IF;
  WITH candidates AS (
    SELECT l.reader_id FROM public.shadow_referral_links_v1 l
    JOIN public.users u ON u.id=l.reader_id
    WHERE (p_user_id IS NULL OR l.reader_id=p_user_id)
      AND NOT EXISTS (SELECT 1 FROM public.shadow_referral_welcome_gifts_v1 g WHERE g.user_id=l.reader_id)
    ORDER BY l.reader_id LIMIT p_limit
  ), reserved AS (
    INSERT INTO public.shadow_referral_welcome_gifts_v1(user_id)
    SELECT reader_id FROM candidates ON CONFLICT(user_id) DO NOTHING
    RETURNING user_id,mail_id
  ), delivered AS (
    INSERT INTO public.reader_mails(id,user_id,sender_type,mail_type,title,message,detail,action_type,reward_type,reward_amount,reference_id,is_read)
    SELECT mail_id,user_id,'system','reward','Referral Welcome Gift',
      'You have received 20,000 Coins and 100 Vouchers!',
      'Claim your one-time welcome gift whenever you are ready. It does not expire.',
      'claim','',0,'referral_welcome_gift_v1',false FROM reserved
    RETURNING id
  ) SELECT count(*) INTO v_sent FROM delivered;
  RETURN jsonb_build_object('ok',true,'sent',v_sent,'batch_limit',p_limit);
END $$;
REVOKE ALL ON FUNCTION public.shadow_referral_welcome_gift_issue_v1(uuid,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_welcome_gift_issue_v1(uuid,integer) TO service_role;
-- No SELECT invocation, trigger or scheduled job in this installation file.
COMMIT;
