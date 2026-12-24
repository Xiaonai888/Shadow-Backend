-- BATCH 121: STAGING / ISOLATED TEST DATABASE ONLY. DO NOT RUN ON PRODUCTION.
-- Real SQL behavior test; all fixture account inserts are rolled back.
-- Requires SQL 060, 079, and 120. No exchange/network requests or credentials.
-- Run this entire file as ONE query, including ROLLBACK.
BEGIN;
DO $account_limit_test$
DECLARE
  prior_count integer;
  slots integer;
  i integer;
  fixture_id uuid;
  accepted boolean;
  failure_message text;
BEGIN
  IF to_regprocedure('public.binance_bot_add_account(uuid,text,text)') IS NULL THEN
    RAISE EXCEPTION 'BATCH_120_REQUIRED';
  END IF;
  SELECT count(*) INTO prior_count FROM public.binance_bot_accounts;
  IF prior_count > 10 THEN RAISE EXCEPTION 'PREEXISTING_ACCOUNT_LIMIT_VIOLATION'; END IF;
  slots := 10-prior_count;
  FOR i IN SELECT pg_catalog.generate_series(1,slots) LOOP
    fixture_id := pg_catalog.md5(pg_catalog.clock_timestamp()::text || pg_catalog.txid_current()::text || i::text)::uuid;
    accepted := public.binance_bot_add_account(fixture_id,'STAGING_ROLLBACK_ACCOUNT','synthetic-not-an-api-key');
    IF accepted IS DISTINCT FROM true THEN RAISE EXCEPTION 'VALID_ACCOUNT_INSERT_REJECTED'; END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.binance_bot_accounts) <> 10 THEN
    RAISE EXCEPTION 'ACCOUNT_SLOT_FILL_FAILED';
  END IF;
  fixture_id := pg_catalog.md5(pg_catalog.clock_timestamp()::text || 'overflow')::uuid;
  BEGIN
    PERFORM public.binance_bot_add_account(fixture_id,'EXCEEDS_LIMIT','synthetic-not-an-api-key');
    RAISE EXCEPTION 'ACCOUNT_LIMIT_NOT_ENFORCED';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS failure_message = MESSAGE_TEXT;
    IF failure_message <> 'ACCOUNT_LIMIT' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.binance_bot_accounts) <> 10 THEN
    RAISE EXCEPTION 'LIMIT_FAILURE_MUTATED_DATABASE';
  END IF;
  RAISE NOTICE 'PASS: Account RPC accepted available slots then rejected 11th. All changes will ROLLBACK.';
END
$account_limit_test$;
ROLLBACK;
