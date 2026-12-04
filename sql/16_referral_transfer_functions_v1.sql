-- INTERNAL debit half of the transfer. Never expose directly as an API/RPC.
-- The canonical reader-wallet credit MUST run in the same SQL transaction,
-- with the same stable request ID, authenticated same owner, and funding provenance.
-- A separate HTTP call / later credit is NOT safe. No integration activated here.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_transfer_debit_v1(
 p_user uuid,p_request_key text,p_diamonds numeric)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE e public.shadow_referral_ledger_v1%ROWTYPE;
BEGIN
 IF p_user IS NULL OR p_request_key IS NULL OR length(p_request_key) NOT BETWEEN 1 AND 250
 OR p_diamonds IS NULL OR p_diamonds::text IN ('NaN','Infinity','-Infinity')
 OR p_diamonds<1 OR p_diamonds<>trunc(p_diamonds) OR p_diamonds>=10000000000000000::numeric
 THEN RAISE EXCEPTION 'REFERRAL_TRANSFER_INVALID'; END IF;
 -- Policy before wallet; wallet lock serializes against withdrawal and spending.
 PERFORM public.shadow_referral_require_enabled_v1();
 PERFORM 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'REFERRAL_WALLET_NOT_FOUND'; END IF;
 SELECT * INTO e FROM public.shadow_referral_ledger_v1 WHERE user_id=p_user AND event_kind='transfer' AND source_key=p_request_key;
 IF FOUND THEN
  IF e.balance_delta<>-p_diamonds OR e.reserved_delta<>0 THEN RAISE EXCEPTION 'REFERRAL_TRANSFER_REPLAY_MISMATCH'; END IF;
  RETURN false; -- caller must return existing successful result, not credit again
 END IF;
 PERFORM public.shadow_referral_apply_ledger_v1(p_user,'transfer',p_request_key,-p_diamonds,0);
 RETURN true; -- caller MUST credit same user's reader wallet or raise/rollback
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_transfer_debit_v1(uuid,text,numeric) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON FUNCTION public.shadow_referral_transfer_debit_v1(uuid,text,numeric) IS 'Internal debit primitive only. Proposed free whole-diamond transfer >=1. True means new debit; false means duplicate. Atomic real reader-wallet credit is mandatory before enabling.';
COMMIT;
