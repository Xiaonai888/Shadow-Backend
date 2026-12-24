-- Batch 118: STAGING ONLY. Requires SQL 075, 101, 107, 113, 114.
-- Atomically release an already verified order and continue its protective lifecycle.
-- This migration does not enable trading, add an exchange submitter or run a worker.
BEGIN;
DO $$
BEGIN
 IF to_regprocedure('public.binance_bot_release_verified_order(uuid,text)') IS NULL
  OR to_regprocedure('public.binance_bot_bind_protective_state(uuid,text)') IS NULL
  OR to_regprocedure('public.binance_bot_arm_protective_revision(uuid,text)') IS NULL
  OR to_regprocedure('public.binance_bot_finalize_protective_exit(uuid,text)') IS NULL
  OR to_regclass('public.binance_bot_protective_drafts') IS NULL
  OR to_regclass('public.binance_bot_protective_exit_claims') IS NULL
 THEN RAISE EXCEPTION 'PROTECTIVE_RECOVERY_DEPENDENCIES_MISSING';
 END IF;
END $$;

CREATE FUNCTION public.binance_bot_release_and_continue_protective(p_account uuid, p_reservation text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_side text; v_symbol text; has_draft boolean; has_claim boolean;
BEGIN
 IF p_account IS NULL OR p_reservation IS NULL OR p_reservation !~ '^shd_[0-9a-f]{32}$'
 THEN RETURN false; END IF;
 -- Same global advisory lock sequence as existing reservation and position ledger.
 PERFORM pg_catalog.pg_advisory_xact_lock(690063);
 PERFORM pg_catalog.pg_advisory_xact_lock(730071);
 SELECT r.side,r.symbol INTO v_side,v_symbol
 FROM public.binance_bot_order_reservations r
 WHERE r.id=p_reservation AND r.account_id=p_account
 AND r.state IN ('RESERVED','UNKNOWN','RECONCILED') FOR UPDATE;
 IF NOT FOUND OR v_side NOT IN ('BUY','SELL') OR v_symbol !~ '^[A-Z0-9]{2,16}USDT$'
 THEN RETURN false; END IF;
 -- A validated protective draft or exit claim is the ONLY signal to continue.
 -- Unprotected orders use the unchanged verified release semantics.
 SELECT EXISTS(SELECT 1 FROM public.binance_bot_protective_drafts d
   WHERE d.reservation_id=p_reservation)
 INTO has_draft;
 SELECT EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_claims c
   WHERE c.exit_reservation_id=p_reservation)
 INTO has_claim;
 IF (v_side='BUY' AND has_claim) OR (v_side='SELL' AND has_draft) THEN
   RETURN false;
 END IF;
 IF has_draft AND NOT EXISTS (SELECT 1 FROM public.binance_bot_protective_drafts d
   WHERE d.reservation_id=p_reservation AND d.account_id=p_account AND d.symbol=v_symbol)
 THEN RETURN false; END IF;
 IF has_claim AND NOT EXISTS (SELECT 1 FROM public.binance_bot_protective_exit_claims c
   WHERE c.exit_reservation_id=p_reservation AND c.account_id=p_account AND c.symbol=v_symbol)
 THEN RETURN false; END IF;
 -- The existing invoker release rechecks the entire position order under lock.
 IF public.binance_bot_release_verified_order(p_account,p_reservation) IS DISTINCT FROM true
 THEN RETURN false; END IF;
 IF v_side='BUY' AND has_draft THEN
   IF public.binance_bot_bind_protective_state(p_account,p_reservation) IS DISTINCT FROM true
   THEN RAISE EXCEPTION 'PROTECTIVE_BINDING_FAILED'; END IF;
   IF public.binance_bot_arm_protective_revision(p_account,p_reservation) IS DISTINCT FROM true
   THEN RAISE EXCEPTION 'PROTECTIVE_ARM_FAILED'; END IF;
 ELSIF v_side='SELL' AND has_claim THEN
   IF public.binance_bot_finalize_protective_exit(p_account,p_reservation) IS DISTINCT FROM true
   THEN RAISE EXCEPTION 'PROTECTIVE_FINALIZATION_FAILED'; END IF;
 END IF;
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.binance_bot_release_and_continue_protective(uuid,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.binance_bot_release_and_continue_protective(uuid,text)
 TO service_role;
COMMIT;
