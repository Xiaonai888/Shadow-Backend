-- STAGING ONLY. Synthetic claims; no wallet, author payout or bank call.
-- Transaction always rolls back. Exceptions fail the test rather than pass.
BEGIN;
DO $$ DECLARE a text:='test-a-'||gen_random_uuid()::text; b text:='test-b-'||gen_random_uuid()::text; u uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); BEGIN
 PERFORM public.shadow_referral_claim_shared_reference_v1(a,'author',NULL);
 PERFORM public.shadow_referral_claim_shared_reference_v1(upper(a),'author',NULL);
 BEGIN
  PERFORM public.shadow_referral_claim_shared_reference_v1(' '||upper(a)||' ','referral',u);
  RAISE EXCEPTION 'TEST_FAILED_AUTHOR_TO_REFERRAL';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'REFERRAL_PAYMENT_REFERENCE_CONFLICT' THEN RAISE; END IF; END;
 PERFORM public.shadow_referral_claim_shared_reference_v1(b,'referral',u);
 PERFORM public.shadow_referral_claim_shared_reference_v1(upper(b),'referral',u);
 BEGIN
  PERFORM public.shadow_referral_claim_shared_reference_v1(b,'author',NULL);
  RAISE EXCEPTION 'TEST_FAILED_REFERRAL_TO_AUTHOR';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'REFERRAL_PAYMENT_REFERENCE_CONFLICT' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.shadow_referral_claim_shared_reference_v1(b,'referral',v);
  RAISE EXCEPTION 'TEST_FAILED_CROSS_REQUEST';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'REFERRAL_PAYMENT_REFERENCE_CONFLICT' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.shadow_referral_claim_shared_reference_v1('','referral',v);
  RAISE EXCEPTION 'TEST_FAILED_EMPTY';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'REFERRAL_PAYMENT_REFERENCE_REQUIRED' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM public.shadow_referral_shared_payment_refs_v1 WHERE reference_key IN (public.shadow_referral_payment_reference_key_v1(a),public.shadow_referral_payment_reference_key_v1(b)))<>2 THEN RAISE EXCEPTION 'TEST_FAILED_RESERVATION_COUNT'; END IF;
END $$;
SELECT 'SHARED_REFERENCE_SYNTHETIC_CLAIMS' test,'PASS' status;
ROLLBACK;
