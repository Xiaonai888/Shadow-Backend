-- TEST ONLY: actual SQL 124 behavior against disposable fixture relations.
BEGIN;
DO $guard$
BEGIN
 IF current_database() <> 'shadow_protection_fixture'
    OR current_user <> 'shadow_protection_fixture_owner'
    OR to_regclass('shadow_protection_fixture_guard.marker') IS NULL
 THEN RAISE EXCEPTION 'Wrong database for fixture tests'; END IF;
END $guard$;
CREATE FUNCTION pg_temp.expect_snapshot(a uuid,e text,s text,want text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE result jsonb;
BEGIN
 result:=public.binance_bot_demo_protection_snapshot(a,e,s);
 IF result->>'status' IS DISTINCT FROM want
    OR result->'researchOnly' IS DISTINCT FROM 'true'::jsonb
    OR result->'executionAllowed' IS DISTINCT FROM 'false'::jsonb
    OR result->>'mode' IS DISTINCT FROM 'SPOT_DEMO'
    OR result->>'accountId' IS DISTINCT FROM a::text
    OR result->>'reservationId' IS DISTINCT FROM e
    OR result->>'symbol' IS DISTINCT FROM s
 THEN RAISE EXCEPTION 'Snapshot contract failed for expected status %',want; END IF;
 IF want <> 'ARMED_SNAPSHOT' AND result ?| ARRAY['entryPrice','stopPrice','takeProfitPrice','quantity','lastTradeId','lastExecutedAt']
 THEN RAISE EXCEPTION 'Passive snapshot exposed armed fields: %',want; END IF;
 RETURN result;
END $$;
DO $cases$
DECLARE
 a constant uuid := '11111111-1111-4111-8111-111111111111';
 b constant uuid := '22222222-2222-4222-8222-222222222222';
 e constant text := 'shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
 x constant text := 'shd_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
 r jsonb; baseline timestamptz;
BEGIN
 r:=pg_temp.expect_snapshot(a,e,'BTCUSDT','ARMED_SNAPSHOT');
 IF (r->>'entryPrice')::numeric IS DISTINCT FROM 100 OR (r->>'stopPrice')::numeric IS DISTINCT FROM 90 OR
    (r->>'takeProfitPrice')::numeric IS DISTINCT FROM 120 OR (r->>'quantity')::numeric IS DISTINCT FROM 1 OR
    r->>'lastTradeId' IS DISTINCT FROM '12' OR (r->>'lastExecutedAt')::timestamptz IS NULL
 THEN RAISE EXCEPTION 'Armed snapshot price or revision mismatch'; END IF;
 IF r->>'at' IS NULL OR (r->>'at')::bigint < floor(extract(epoch FROM statement_timestamp())*1000)::bigint-5000
    OR (r->>'at')::bigint > floor(extract(epoch FROM clock_timestamp())*1000)::bigint
 THEN RAISE EXCEPTION 'Armed snapshot timestamp invalid'; END IF;
 RAISE NOTICE 'PASS armed snapshot contract';

 PERFORM pg_temp.expect_snapshot(NULL,NULL,NULL,'INVALID_SCOPE');
 PERFORM pg_temp.expect_snapshot(a,'invalid','BTCUSDT','INVALID_SCOPE');
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSD','INVALID_SCOPE');
 PERFORM pg_temp.expect_snapshot(b,e,'BTCUSDT','NOT_FOUND');
 PERFORM pg_temp.expect_snapshot(a,e,'ETHUSDT','NOT_FOUND');
 PERFORM pg_temp.expect_snapshot(a,x,'BTCUSDT','NOT_FOUND');
 RAISE NOTICE 'PASS invalid scope, account isolation, symbol and missing reservation';

 UPDATE public.binance_bot_order_reservations SET state='RESERVED' WHERE id=e;
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','ENTRY_PENDING');
 UPDATE public.binance_bot_order_reservations SET state='RECONCILED' WHERE id=e;
 UPDATE public.binance_bot_order_reservations SET side='SELL' WHERE id=e;
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','BINDING_MISMATCH');
 UPDATE public.binance_bot_order_reservations SET side='BUY' WHERE id=e;
 SELECT last_executed_at INTO baseline FROM public.binance_bot_protective_state WHERE reservation_id=e;
 DELETE FROM public.binance_bot_protective_state WHERE reservation_id=e;
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','NOT_BOUND');
 INSERT INTO public.binance_bot_protective_state VALUES(e,a,'BTCUSDT',1,12,baseline,12,baseline);
 UPDATE public.binance_bot_positions SET quantity=2 WHERE account_id=a AND symbol='BTCUSDT';
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','BINDING_MISMATCH');
 UPDATE public.binance_bot_positions SET quantity=1 WHERE account_id=a AND symbol='BTCUSDT';
 UPDATE public.binance_bot_positions SET last_executed_at=now()-interval '31 days' WHERE account_id=a;
 UPDATE public.binance_bot_protective_state SET last_executed_at=now()-interval '31 days',armed_executed_at=now()-interval '31 days' WHERE reservation_id=e;
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','BINDING_MISMATCH');
 UPDATE public.binance_bot_positions SET last_executed_at=baseline WHERE account_id=a;
 UPDATE public.binance_bot_protective_state SET last_executed_at=baseline,armed_executed_at=baseline WHERE reservation_id=e;
 UPDATE public.binance_bot_protective_state SET armed_trade_id=11 WHERE reservation_id=e;
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','REARM_REQUIRED');
 UPDATE public.binance_bot_protective_state SET armed_trade_id=12 WHERE reservation_id=e;
 RAISE NOTICE 'PASS reserved, binding, missing state, quantity, stale and rearm cases';

 UPDATE public.binance_bot_demo_control SET enabled=false WHERE account_id=a;
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','CONTROL_BLOCKED');
 UPDATE public.binance_bot_demo_control SET enabled=true WHERE account_id=a;
 UPDATE public.binance_bot_accounts SET connected=false WHERE id=a;
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','CONTROL_BLOCKED');
 UPDATE public.binance_bot_accounts SET connected=true WHERE id=a;
 UPDATE public.binance_bot_active_account SET account_id=b;
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','CONTROL_BLOCKED');
 UPDATE public.binance_bot_active_account SET account_id=a;
 INSERT INTO public.binance_bot_order_reservations VALUES(x,b,'ETHUSDT','BUY','UNKNOWN');
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','CONTROL_BLOCKED');
 DELETE FROM public.binance_bot_order_reservations WHERE id=x;
 RAISE NOTICE 'PASS stop switch, disconnected account, active account and global unknown gate';

 INSERT INTO public.binance_bot_order_reservations VALUES(x,a,'BTCUSDT','SELL','RESERVED');
 INSERT INTO public.binance_bot_protective_exit_claims VALUES(e,a,'BTCUSDT',x);
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','EXIT_PENDING');
 UPDATE public.binance_bot_order_reservations SET state='RECONCILED' WHERE id=x;
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','EXIT_RECONCILIATION_REQUIRED');
 INSERT INTO public.binance_bot_protective_exit_history VALUES(x,e,a,0);
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','EXIT_FINALIZED');
 UPDATE public.binance_bot_protective_exit_history SET remaining_quantity=0.25 WHERE exit_reservation_id=x;
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','EXIT_RECONCILIATION_REQUIRED');
 UPDATE public.binance_bot_protective_exit_claims SET account_id=b WHERE entry_reservation_id=e;
 PERFORM pg_temp.expect_snapshot(a,e,'BTCUSDT','BINDING_MISMATCH');
 RAISE NOTICE 'PASS pending, finalized, partial, unverified and wrong-account exit claims';
END $cases$;
ROLLBACK;
