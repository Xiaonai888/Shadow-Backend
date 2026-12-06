-- STAGING ONLY. Do NOT run on the production database.
-- Run the entire file together, including ROLLBACK. No simulated bank or reader
-- refund; this only tests the existing internal commission reversal primitive.
-- Requires an existing dedicated staging commission with no previous reversal.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
CREATE TEMP TABLE refund_test_result(test text,status text,detail text) ON COMMIT DROP;
DO $$
DECLARE x record; k text; a numeric; b numeric; expected numeric; v_wallet public.shadow_referral_wallets_v1%ROWTYPE; v_recovery record;
BEGIN
 SELECT c.id,c.source_unlock_key,c.actual_paid_diamonds,c.commission_diamonds,
        l.referrer_id,w.balance_diamonds,w.reserved_diamonds
 INTO x FROM public.shadow_referral_commissions_v1 c
 JOIN public.shadow_referral_links_v1 l ON l.reader_id=c.reader_id
 JOIN public.shadow_referral_wallets_v1 w ON w.user_id=l.referrer_id
 WHERE NOT EXISTS(SELECT 1 FROM public.shadow_referral_commission_reversals_v1 r WHERE r.commission_id=c.id)
 AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_recovery_v1 d WHERE d.user_id=l.referrer_id AND d.recovered_diamonds<d.owed_diamonds)
 ORDER BY c.created_at,c.id LIMIT 1;
 IF NOT FOUND THEN
  INSERT INTO refund_test_result VALUES('FIXTURE','MANUAL_REQUIRED','Create a dedicated eligible commission through the staging purchase workflow first.'); RETURN;
 END IF;
 k:='staging-refund-test:'||gen_random_uuid()::text;
 expected:=least(x.commission_diamonds,x.balance_diamonds-x.reserved_diamonds);
 a:=public.shadow_referral_reverse_with_recovery_v1(x.source_unlock_key,k,x.actual_paid_diamonds);
 b:=public.shadow_referral_reverse_with_recovery_v1(x.source_unlock_key,k,x.actual_paid_diamonds);
 IF a IS DISTINCT FROM x.commission_diamonds OR b IS DISTINCT FROM a THEN RAISE EXCEPTION 'REVERSAL_AMOUNT_OR_REPLAY_MISMATCH'; END IF;
 INSERT INTO refund_test_result VALUES('REVERSAL_AMOUNT_REPLAY','PASS','10% reversal and stable replay');
 SELECT v.reversed_diamonds,d.owed_diamonds,d.recovered_diamonds INTO STRICT v_recovery
 FROM public.shadow_referral_commission_reversals_v1 v JOIN public.shadow_referral_recovery_v1 d ON d.reversal_id=v.id WHERE v.refund_source_key=k AND v.commission_id=x.id;
 IF v_recovery.reversed_diamonds IS DISTINCT FROM a OR v_recovery.owed_diamonds IS DISTINCT FROM a OR v_recovery.recovered_diamonds IS DISTINCT FROM expected THEN RAISE EXCEPTION 'RECOVERY_MISMATCH'; END IF;
 SELECT rw.* INTO STRICT v_wallet FROM public.shadow_referral_wallets_v1 rw WHERE rw.user_id=x.referrer_id;
 IF v_wallet.balance_diamonds IS DISTINCT FROM x.balance_diamonds-expected OR v_wallet.reserved_diamonds IS DISTINCT FROM x.reserved_diamonds THEN RAISE EXCEPTION 'WALLET_OR_RESERVE_MISMATCH'; END IF;
 INSERT INTO refund_test_result VALUES('RECOVERY_AND_RESERVED_BALANCE','PASS','Only available referral balance recovered; reserved balance unchanged');
 BEGIN
  PERFORM public.shadow_referral_reverse_with_recovery_v1(x.source_unlock_key,k||':duplicate',x.actual_paid_diamonds);
  RAISE EXCEPTION 'TEST_UNEXPECTED_DUPLICATE_REVERSAL';
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM <> 'REFERRAL_REFUND_EXCEEDS_ORIGINAL' THEN RAISE; END IF;
 END;
 INSERT INTO refund_test_result VALUES('OVER_REVERSAL_GUARD','PASS','Second refund key cannot reverse the same full commission again');
 INSERT INTO refund_test_result VALUES('CANONICAL_REFUND_TRANSACTION','MANUAL_REQUIRED','This primitive test does not prove actual refund, author/platform reconciliation or chargeback provenance.');
END; $$;
SELECT * FROM refund_test_result ORDER BY test;
ROLLBACK;
