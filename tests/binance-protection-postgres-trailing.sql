-- TEST ONLY: actual SQL 127 behavior against disposable fixture relations.
BEGIN;
DO $guard$
BEGIN
 IF current_database() <> 'shadow_protection_fixture'
    OR current_user <> 'shadow_protection_fixture_owner'
    OR to_regclass('shadow_protection_fixture_guard.marker') IS NULL
 THEN RAISE EXCEPTION 'Wrong database for fixture tests'; END IF;
END $guard$;
CREATE FUNCTION pg_temp.expect_peak(a uuid,e text,s text,tr text,executed timestamptz,bid numeric,at_time timestamptz,want numeric)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
 r:=public.binance_bot_record_trailing_preview(a,e,s,tr,executed,bid,at_time);
 IF r->'researchOnly' IS DISTINCT FROM 'true'::jsonb OR r->'executionAllowed' IS DISTINCT FROM 'false'::jsonb THEN
  RAISE EXCEPTION 'Trailing result is not research-only';
 END IF;
 IF want IS NULL THEN
  IF r->>'status' IS DISTINCT FROM 'BLOCKED' OR r ? 'peak' THEN RAISE EXCEPTION 'Expected blocked trailing preview'; END IF;
 ELSE
  IF r->>'status' IS DISTINCT FROM 'PEAK_RECORDED' OR (r->>'peak')::numeric IS DISTINCT FROM want THEN
   RAISE EXCEPTION 'Trailing peak mismatch, expected %',want;
  END IF;
 END IF;
END $$;
DO $cases$
DECLARE
 a constant uuid := '11111111-1111-4111-8111-111111111111';
 b constant uuid := '22222222-2222-4222-8222-222222222222';
 e constant text := 'shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
 old_exec timestamptz; new_exec timestamptz; last_at timestamptz;
 state_before jsonb; state_after jsonb; observed numeric;
BEGIN
 SELECT last_executed_at INTO old_exec FROM public.binance_bot_protective_state WHERE reservation_id=e;
 SELECT jsonb_build_array(
  (SELECT to_jsonb(r) FROM public.binance_bot_order_reservations r WHERE id=e),
  (SELECT to_jsonb(p) FROM public.binance_bot_positions p WHERE account_id=a AND symbol='BTCUSDT'),
  (SELECT to_jsonb(c) FROM public.binance_bot_demo_control c WHERE account_id=a),
  (SELECT to_jsonb(s) FROM public.binance_bot_protective_state s WHERE reservation_id=e),
  (SELECT to_jsonb(d) FROM public.binance_bot_protective_drafts d WHERE reservation_id=e)
 ) INTO state_before;

 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','12',old_exec,95,clock_timestamp(),100);
 PERFORM pg_sleep(0.003);
 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','12',old_exec,110,clock_timestamp(),110);
 PERFORM pg_sleep(0.003); last_at:=clock_timestamp();
 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','12',old_exec,105,last_at,110);
 RAISE NOTICE 'PASS entry-price floor and monotonic peak for same revision';

 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','12',old_exec,200,last_at,NULL);
 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','12',old_exec,200,last_at-interval '1 millisecond',NULL);
 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','12',old_exec,200,clock_timestamp()-interval '3 seconds',NULL);
 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','12',old_exec,200,clock_timestamp()+interval '1 hour',NULL);
 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','12',old_exec,0,clock_timestamp(),NULL);
 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','12',old_exec,1e16,clock_timestamp(),NULL);
 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','11',old_exec,200,clock_timestamp(),NULL);
 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','12',old_exec-interval '1 second',200,clock_timestamp(),NULL);
 PERFORM pg_temp.expect_peak(b,e,'BTCUSDT','12',old_exec,200,clock_timestamp(),NULL);
 PERFORM pg_temp.expect_peak(a,e,'ETHUSDT','12',old_exec,200,clock_timestamp(),NULL);
 SELECT peak INTO observed FROM public.binance_bot_demo_trailing_preview WHERE reservation_id=e;
 IF observed IS DISTINCT FROM 110 THEN RAISE EXCEPTION 'Invalid observation changed peak'; END IF;
 IF (SELECT count(*) FROM public.binance_bot_demo_trailing_preview)<>1 THEN RAISE EXCEPTION 'Unexpected trailing row count'; END IF;
 RAISE NOTICE 'PASS replay, older/future/stale timestamps, invalid price, revision, account and symbol';

 SELECT jsonb_build_array(
  (SELECT to_jsonb(r) FROM public.binance_bot_order_reservations r WHERE id=e),
  (SELECT to_jsonb(p) FROM public.binance_bot_positions p WHERE account_id=a AND symbol='BTCUSDT'),
  (SELECT to_jsonb(c) FROM public.binance_bot_demo_control c WHERE account_id=a),
  (SELECT to_jsonb(s) FROM public.binance_bot_protective_state s WHERE reservation_id=e),
  (SELECT to_jsonb(d) FROM public.binance_bot_protective_drafts d WHERE reservation_id=e)
 ) INTO state_after;
 IF state_after IS DISTINCT FROM state_before OR (SELECT count(*) FROM public.binance_bot_order_reservations)<>1
    OR EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_claims)
    OR EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_history)
 THEN RAISE EXCEPTION 'Research peak mutated authoritative fixture state'; END IF;
 RAISE NOTICE 'PASS no reservation, position, control, draft or exit claim changes';

 -- Rebind to a genuinely new position revision: the prior peak must not carry.
 new_exec:=now()-interval '30 minutes';
 UPDATE public.binance_bot_positions SET last_trade_id=13,last_executed_at=new_exec WHERE account_id=a AND symbol='BTCUSDT';
 UPDATE public.binance_bot_protective_state SET last_trade_id=13,last_executed_at=new_exec,
  armed_trade_id=13,armed_executed_at=new_exec WHERE reservation_id=e;
 PERFORM pg_sleep(0.003);
 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','13',new_exec,101,clock_timestamp(),101);
 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','12',old_exec,500,clock_timestamp(),NULL);
 UPDATE public.binance_bot_demo_control SET enabled=false WHERE account_id=a;
 PERFORM pg_temp.expect_peak(a,e,'BTCUSDT','13',new_exec,500,clock_timestamp(),NULL);
 SELECT peak INTO observed FROM public.binance_bot_demo_trailing_preview WHERE reservation_id=e;
 IF observed IS DISTINCT FROM 101 THEN RAISE EXCEPTION 'Blocked or old revision changed new peak'; END IF;
 RAISE NOTICE 'PASS new revision resets peak and disabled control blocks writes';
END $cases$;
ROLLBACK;
