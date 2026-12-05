-- Called only by shadow_referral_transfer_atomic_v1 in the same DB transaction.
-- Existing reader wallet uses numeric(20,6) diamonds and integer coins/vouchers.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_credit_reader_wallet_bridge_v1(p_user uuid,p_request_key text,p_diamonds numeric)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE e public.shadow_referral_ledger_v1%ROWTYPE;
 r public.shadow_referral_legacy_credit_receipts_v1%ROWTYPE;
 w public.user_wallets%ROWTYPE;
BEGIN
 PERFORM public.shadow_referral_require_enabled_v1();
 IF p_user IS NULL OR p_request_key IS NULL OR length(p_request_key) NOT BETWEEN 1 AND 250 OR p_diamonds IS NULL
 OR p_diamonds::text IN ('NaN','Infinity','-Infinity') OR p_diamonds<1 OR p_diamonds<>trunc(p_diamonds) OR p_diamonds>=100000000000000::numeric
 THEN RAISE EXCEPTION 'REFERRAL_LEGACY_TRANSFER_INVALID'; END IF;
 -- Referral wallet first; canonical reader wallet second. Callers must follow this lock order.
 PERFORM 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WALLET_NOT_FOUND'; END IF;
 SELECT * INTO e FROM public.shadow_referral_ledger_v1 WHERE user_id=p_user AND event_kind='transfer' AND source_key=p_request_key;
 IF NOT FOUND OR e.balance_delta<>-p_diamonds OR e.reserved_delta<>0 THEN RAISE EXCEPTION 'REFERRAL_TRANSFER_DEBIT_REQUIRED'; END IF;
 SELECT * INTO r FROM public.shadow_referral_legacy_credit_receipts_v1 WHERE user_id=p_user AND credit_kind='transfer' AND source_key=p_request_key;
 IF FOUND THEN
  IF r.diamonds<>p_diamonds THEN RAISE EXCEPTION 'REFERRAL_LEGACY_TRANSFER_REPLAY_MISMATCH'; END IF;
  RETURN true;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_user) THEN RAISE EXCEPTION 'REFERRAL_LEGACY_USER_NOT_FOUND'; END IF;
 INSERT INTO public.user_wallets(user_id) VALUES(p_user) ON CONFLICT(user_id) DO NOTHING;
 SELECT * INTO STRICT w FROM public.user_wallets WHERE user_id=p_user FOR UPDATE;
 IF w.diamond_balance+p_diamonds>=100000000000000::numeric THEN RAISE EXCEPTION 'REFERRAL_LEGACY_WALLET_LIMIT'; END IF;
 UPDATE public.user_wallets SET diamond_balance=diamond_balance+p_diamonds,updated_at=clock_timestamp()
 WHERE user_id=p_user RETURNING * INTO STRICT w;
 INSERT INTO public.shadow_referral_legacy_credit_receipts_v1(user_id,credit_kind,source_key,diamonds,diamond_balance_after,coin_balance_after,voucher_balance_after)
 VALUES(p_user,'transfer',p_request_key,p_diamonds,w.diamond_balance,w.gem_balance,w.voucher_balance);
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_credit_reader_wallet_bridge_v1(uuid,text,numeric) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
