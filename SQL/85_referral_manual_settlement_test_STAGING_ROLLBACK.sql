-- STAGING ONLY. Run SQL 84 from Batch 38 on an isolated staging Supabase first.
-- Replace the NULL below with the UUID of a dedicated, unused staging reader.
-- Never use a production reader. No external bank calls or R2 writes occur.
-- The inner exception block always rolls back ALL fixture mutations even if
-- the caller commits the outer transaction; the final ROLLBACK is extra safety.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
CREATE TEMP TABLE referral_settlement_test_result(test text,status text,detail text) ON COMMIT DROP;
DO $$
DECLARE
  v_user uuid := 'UUID-OF-STAGING-TEST-READER'::uuid; -- replace ONLY on isolated staging: 'your-test-user-uuid'::uuid
  v_actor uuid := gen_random_uuid();
  v_nonce text := replace(gen_random_uuid()::text,'-','');
  v_rpc regprocedure := to_regprocedure('public.shadow_referral_manual_settlement_server_v1(text,uuid,uuid,text,numeric,text,text,boolean)');
  v_profile public.shadow_referral_reader_payment_profiles_v1%ROWTYPE;
  v_request public.shadow_referral_withdrawal_requests_v1%ROWTYPE;
  v_second public.shadow_referral_withdrawal_requests_v1%ROWTYPE;
  v_snapshot jsonb;
  v_result jsonb;
  v_ref text := 'STAGING-REF-'||v_nonce;
  v_author_ref text := 'STAGING-AUTHOR-'||v_nonce;
  v_receipt text;
  v_checks text[] := ARRAY[]::text[];
  v_step text := 'PRECONDITIONS';
  v_error text;
  v_state text;
BEGIN
  IF v_rpc IS NULL THEN
    INSERT INTO referral_settlement_test_result VALUES('SQL84_INSTALLED','FAIL','Run SQL 84 in isolated staging first.'); RETURN;
  END IF;
  IF has_function_privilege('anon',v_rpc,'EXECUTE') OR has_function_privilege('authenticated',v_rpc,'EXECUTE') OR has_function_privilege('service_role',v_rpc,'EXECUTE') THEN
    INSERT INTO referral_settlement_test_result VALUES('RPC_PRIVATE','FAIL','SQL 84 must remain closed during this test.'); RETURN;
  END IF;
  INSERT INTO referral_settlement_test_result VALUES('RPC_PRIVATE','PASS','SQL 84 installed; API execute denied.');
  IF v_user IS NULL THEN
    INSERT INTO referral_settlement_test_result VALUES('STAGING_FIXTURE','MANUAL_REQUIRED','Set v_user to the UUID of a dedicated unused staging reader.'); RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND NOT enabled) OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls)) THEN
    INSERT INTO referral_settlement_test_result VALUES('STAGING_PRECONDITIONS','FAIL','Requires disabled policy and trusted SQL installer.'); RETURN;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=v_user) OR EXISTS(SELECT 1 FROM public.shadow_referral_codes_v1 WHERE user_id=v_user) OR EXISTS(SELECT 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=v_user) OR EXISTS(SELECT 1 FROM public.shadow_referral_reader_payment_profiles_v1 WHERE user_id=v_user) OR EXISTS(SELECT 1 FROM public.shadow_referral_links_v1 WHERE reader_id=v_user OR referrer_id=v_user) THEN
    INSERT INTO referral_settlement_test_result VALUES('STAGING_FIXTURE','FAIL','Choose an existing staging reader with no referral state.'); RETURN;
  END IF;
  BEGIN
    v_step:='FIXTURE_AND_RESERVE';
    -- All mutations below are temporary. No real commission or receipt is claimed.
    UPDATE public.shadow_referral_policy_v1 SET enabled=true WHERE id=1 AND NOT enabled;
    IF NOT FOUND THEN RAISE EXCEPTION 'POLICY_CHANGED'; END IF;
    INSERT INTO public.shadow_referral_codes_v1(user_id,code) VALUES(v_user,upper(v_nonce));
    PERFORM public.shadow_referral_apply_ledger_v1(v_user,'commission','staging-only:'||v_nonce,2000,0);
    INSERT INTO public.shadow_referral_reader_payment_profiles_v1(user_id,bank_name,account_name,qr_object_key,verified_by)
    VALUES(v_user,'STAGING TEST','STAGING TEST ONLY','staging-test/'||v_nonce||'.png',v_actor) RETURNING * INTO v_profile;
    v_snapshot:=jsonb_build_object('profile_id',v_profile.id,'bank_name',v_profile.bank_name,'account_name',v_profile.account_name,'qr_object_key',v_profile.qr_object_key);
    v_request:=public.shadow_referral_request_withdrawal_v1(v_user,'staging-settle:'||v_nonce,1000,0.01,v_snapshot);
    IF v_request.status IS DISTINCT FROM 'pending' OR v_request.amount_usd IS DISTINCT FROM 10::numeric OR NOT EXISTS(SELECT 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=v_user AND balance_diamonds=2000 AND reserved_diamonds=1000) THEN RAISE EXCEPTION 'RESERVE_MISMATCH'; END IF;
    v_checks:=array_append(v_checks,v_step);
    v_step:='START_AND_REPLAY';
    v_result:=public.shadow_referral_manual_settlement_server_v1('start',v_request.id,v_actor);
    IF v_result->>'phase' IS DISTINCT FROM 'started' OR v_result->>'status' IS DISTINCT FROM 'processing' THEN RAISE EXCEPTION 'START_MISMATCH'; END IF;
    IF public.shadow_referral_manual_settlement_server_v1('start',v_request.id,v_actor) IS DISTINCT FROM v_result THEN RAISE EXCEPTION 'START_REPLAY_MISMATCH'; END IF;
    v_checks:=array_append(v_checks,v_step);
    v_step:='CANCEL_AFTER_START_DENIED';
    BEGIN
      PERFORM public.shadow_referral_resolve_withdrawal_v1(v_user,v_request.id,'cancelled',v_user,NULL,NULL);
      RAISE EXCEPTION 'UNEXPECTED_SUCCESS';
    EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REFERRAL_WITHDRAWAL_INVALID_TRANSITION' THEN RAISE; END IF; END;
    v_checks:=array_append(v_checks,v_step);
    v_step:='WRONG_AMOUNT_DENIED';
    BEGIN
      PERFORM public.shadow_referral_manual_settlement_server_v1('record',v_request.id,v_actor,v_ref,10.01,NULL,'Staging only',true);
      RAISE EXCEPTION 'UNEXPECTED_SUCCESS';
    EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REFERRAL_PAYMENT_AMOUNT_MISMATCH' THEN RAISE; END IF; END;
    v_checks:=array_append(v_checks,v_step);
    v_step:='AUTHOR_REFERENCE_REUSE_DENIED';
    PERFORM public.shadow_referral_claim_shared_reference_v1(v_author_ref,'author',NULL);
    BEGIN
      PERFORM public.shadow_referral_manual_settlement_server_v1('record',v_request.id,v_actor,v_author_ref,10,NULL,'Staging only',true);
      RAISE EXCEPTION 'UNEXPECTED_SUCCESS';
    EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REFERRAL_PAYMENT_REFERENCE_CONFLICT' THEN RAISE; END IF; END;
    v_checks:=array_append(v_checks,v_step);
    v_step:='RECORD_REFERENCE_AND_REPLAY';
    v_result:=public.shadow_referral_manual_settlement_server_v1('record',v_request.id,v_actor,v_ref,10,NULL,'Staging only',true);
    IF v_result->>'phase' IS DISTINCT FROM 'recorded' OR v_result->>'reference' IS DISTINCT FROM v_ref THEN RAISE EXCEPTION 'RECORD_MISMATCH'; END IF;
    IF public.shadow_referral_manual_settlement_server_v1('record',v_request.id,v_actor,v_ref,10,NULL,'Staging only',true) IS DISTINCT FROM v_result THEN RAISE EXCEPTION 'RECORD_REPLAY_MISMATCH'; END IF;
    v_checks:=array_append(v_checks,v_step);
    v_step:='REJECT_AFTER_RECORD_DENIED';
    BEGIN
      PERFORM public.shadow_referral_manual_settlement_server_v1('reject_no_transfer',v_request.id,v_actor,NULL,NULL,NULL,'Staging only',true);
      RAISE EXCEPTION 'UNEXPECTED_SUCCESS';
    EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REFERRAL_WITHDRAWAL_INVALID_TRANSITION' THEN RAISE; END IF; END;
    v_checks:=array_append(v_checks,v_step);
    v_step:='COMPLETE_WITHOUT_EVIDENCE_DENIED';
    BEGIN
      PERFORM public.shadow_referral_resolve_withdrawal_v1(v_user,v_request.id,'completed',v_actor,v_ref,'Staging only');
      RAISE EXCEPTION 'UNEXPECTED_SUCCESS';
    EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REFERRAL_PAYMENT_PROOF_REQUIRED' THEN RAISE; END IF; END;
    v_checks:=array_append(v_checks,v_step);
    v_step:='COMPLETE_ATOMIC_AND_REPLAY';
    -- A synthetic receipt key tests SQL only; actual storage is tested separately.
    v_receipt:='referral-payout-receipts/'||v_request.id::text||'/r2-'||gen_random_uuid()::text||'.png';
    v_result:=public.shadow_referral_manual_settlement_server_v1('complete',v_request.id,v_actor,v_ref,10,v_receipt,NULL,true);
    IF v_result->>'phase' IS DISTINCT FROM 'completed' OR v_result->>'status' IS DISTINCT FROM 'completed' THEN RAISE EXCEPTION 'COMPLETE_MISMATCH'; END IF;
    IF public.shadow_referral_manual_settlement_server_v1('complete',v_request.id,v_actor,v_ref,10,v_receipt,NULL,true) IS DISTINCT FROM v_result THEN RAISE EXCEPTION 'COMPLETE_REPLAY_MISMATCH'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=v_user AND balance_diamonds=1000 AND reserved_diamonds=0) OR (SELECT count(*) FROM public.shadow_referral_ledger_v1 WHERE user_id=v_user AND event_kind='withdrawal_paid' AND source_key=v_request.id::text AND balance_delta=-1000 AND reserved_delta=-1000)<>1 OR NOT EXISTS(SELECT 1 FROM public.shadow_referral_withdrawal_payment_evidence_v1 WHERE request_id=v_request.id AND payment_reference=v_ref AND verification_method='owner_bank_app_receipt' AND amount_usd=10) THEN RAISE EXCEPTION 'SETTLEMENT_LEDGER_OR_EVIDENCE_MISMATCH'; END IF;
    v_checks:=array_append(v_checks,v_step);
    v_step:='SECOND_REQUEST_REJECT_RELEASE_ONCE';
    v_second:=public.shadow_referral_request_withdrawal_v1(v_user,'staging-reject:'||v_nonce,1000,0.01,v_snapshot);
    PERFORM public.shadow_referral_manual_settlement_server_v1('start',v_second.id,v_actor);
    v_result:=public.shadow_referral_manual_settlement_server_v1('reject_no_transfer',v_second.id,v_actor,NULL,NULL,NULL,'Staging no transfer',true);
    IF v_result->>'status' IS DISTINCT FROM 'rejected' OR v_result->>'phase' IS DISTINCT FROM 'rejected' THEN RAISE EXCEPTION 'REJECT_MISMATCH'; END IF;
    IF public.shadow_referral_manual_settlement_server_v1('reject_no_transfer',v_second.id,v_actor,NULL,NULL,NULL,'Staging no transfer',true) IS DISTINCT FROM v_result THEN RAISE EXCEPTION 'REJECT_REPLAY_MISMATCH'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=v_user AND balance_diamonds=1000 AND reserved_diamonds=0) OR (SELECT count(*) FROM public.shadow_referral_ledger_v1 WHERE user_id=v_user AND event_kind='withdrawal_release' AND source_key=v_second.id::text AND reserved_delta=-1000 AND balance_delta=0)<>1 THEN RAISE EXCEPTION 'RELEASE_MISMATCH'; END IF;
    v_checks:=array_append(v_checks,v_step);
    -- A dedicated SQLSTATE marks intentional rollback of this subtransaction.
    RAISE EXCEPTION USING ERRCODE='Z0001',MESSAGE='STAGING_FIXTURE_ROLLBACK';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_error=MESSAGE_TEXT,v_state=RETURNED_SQLSTATE;
  END;
  INSERT INTO referral_settlement_test_result SELECT t,'PASS','Executed in rolled-back staging subtransaction' FROM unnest(v_checks) AS t;
  IF v_state IS DISTINCT FROM 'Z0001' OR v_error IS DISTINCT FROM 'STAGING_FIXTURE_ROLLBACK' THEN
    INSERT INTO referral_settlement_test_result VALUES(v_step,'FAIL',v_state||': '||v_error);
  END IF;
  INSERT INTO referral_settlement_test_result VALUES('FIXTURE_ROLLED_BACK',CASE WHEN EXISTS(SELECT 1 FROM public.shadow_referral_codes_v1 WHERE user_id=v_user) OR EXISTS(SELECT 1 FROM public.shadow_referral_wallets_v1 WHERE user_id=v_user) OR EXISTS(SELECT 1 FROM public.shadow_referral_reader_payment_profiles_v1 WHERE user_id=v_user) OR EXISTS(SELECT 1 FROM public.shadow_referral_policy_v1 WHERE id=1 AND enabled) THEN 'FAIL' ELSE 'PASS' END,'No test referral state remains; policy remains disabled.');
  INSERT INTO referral_settlement_test_result VALUES('LIVE_OWNER_PIN_R2_BANK','MANUAL_REQUIRED','Simulated SQL only; real bank transfer, PIN, receipt storage and HTTP not tested.');
END $$;
SELECT * FROM referral_settlement_test_result ORDER BY status,test;
ROLLBACK;
