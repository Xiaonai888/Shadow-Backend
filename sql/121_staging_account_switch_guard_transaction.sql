-- BATCH 121: STAGING / ISOLATED TEST DATABASE ONLY. DO NOT RUN ON PRODUCTION.
-- Functional guard test with synthetic pending order; no Binance order is sent.
-- Assumes no pre-existing unresolved reservation and at least one account slot.
-- Every write, including synthetic reservation/account, is rolled back.
-- Requires SQL 060, 069, 079, and 120. Run the ENTIRE file as one query.
BEGIN;
DO $account_guard_test$
DECLARE
  fixture_id uuid;
  order_id text;
  initial_active uuid;
  error_message text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.binance_bot_order_reservations WHERE state IN ('RESERVED','UNKNOWN')) THEN
    RAISE EXCEPTION 'STAGING_CLEAR_PENDING_RESERVATIONS_FIRST';
  END IF;
  IF (SELECT count(*) FROM public.binance_bot_accounts) >= 10 THEN
    RAISE EXCEPTION 'STAGING_REQUIRES_ONE_FREE_ACCOUNT_SLOT';
  END IF;
  fixture_id := pg_catalog.md5(pg_catalog.clock_timestamp()::text || pg_catalog.txid_current()::text)::uuid;
  order_id := 'shd_' || pg_catalog.md5(pg_catalog.clock_timestamp()::text || fixture_id::text);
  SELECT account_id INTO initial_active FROM public.binance_bot_active_account WHERE singleton=true;
  IF public.binance_bot_add_account(fixture_id,'STAGING_ROLLBACK_ACCOUNT','synthetic-not-an-api-key') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'FIXTURE_ACCOUNT_CREATION_FAILED';
  END IF;
  INSERT INTO public.binance_bot_order_reservations(id,account_id,symbol,side,quantity,state)
  VALUES(order_id,fixture_id,'BTCUSDT','BUY',1,'RESERVED');
  BEGIN
    UPDATE public.binance_bot_accounts SET connected=false,credentials=null WHERE id=fixture_id;
    RAISE EXCEPTION 'PENDING_ACCOUNT_DISCONNECT_WAS_ALLOWED';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS error_message = MESSAGE_TEXT;
    IF error_message <> 'ACCOUNT_BUSY' THEN RAISE; END IF;
  END;
  IF NOT EXISTS(SELECT 1 FROM public.binance_bot_accounts WHERE id=fixture_id AND connected=true AND credentials IS NOT NULL) THEN
    RAISE EXCEPTION 'ACCOUNT_GUARD_CHANGED_ROW';
  END IF;
  BEGIN
    PERFORM public.binance_bot_select_account(fixture_id);
    RAISE EXCEPTION 'PENDING_ACCOUNT_SWITCH_WAS_ALLOWED';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS error_message = MESSAGE_TEXT;
    IF error_message <> 'ACCOUNT_BUSY' THEN RAISE; END IF;
  END;
  IF (SELECT account_id FROM public.binance_bot_active_account WHERE singleton=true) IS DISTINCT FROM initial_active THEN
    RAISE EXCEPTION 'ACTIVE_ACCOUNT_CHANGED_DURING_PENDING';
  END IF;
  RAISE NOTICE 'PASS: Pending reservation blocks account disconnect and switch. All changes will ROLLBACK.';
END
$account_guard_test$;
ROLLBACK;
