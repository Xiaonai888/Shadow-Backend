-- Negative tests. Never accepts stale revisions, bad account, wrong scope or pending orders.
BEGIN;
DO $test$
DECLARE a uuid := '77777777-7777-4777-8777-777777777777';
        wrong_account uuid := '99999999-9999-4999-8999-999999999999';
        entry text := 'shd_77777777777777777777777777777777';
        exit_id text := 'shd_88888888888888888888888888888888';
        wrong text := 'shd_99999999999999999999999999999999';
        old_time timestamptz := '2026-01-01 00:00:00+00';
        new_time timestamptz := '2026-01-02 00:00:00+00';
BEGIN
 IF public.binance_bot_arm_protective_revision_bound(wrong_account,entry,exit_id,'SOLUSDT',0.59,72,new_time,71,old_time) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_WRONG_ACCOUNT_REARMED'; END IF;
 IF public.binance_bot_arm_protective_revision_bound(a,wrong,exit_id,'SOLUSDT',0.59,72,new_time,71,old_time) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_WRONG_ENTRY_REARMED'; END IF;
 IF public.binance_bot_arm_protective_revision_bound(a,entry,wrong,'SOLUSDT',0.59,72,new_time,71,old_time) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_WRONG_EXIT_REARMED'; END IF;
 IF public.binance_bot_arm_protective_revision_bound(a,entry,exit_id,'BTCUSDT',0.59,72,new_time,71,old_time) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_WRONG_SYMBOL_REARMED'; END IF;
 IF public.binance_bot_arm_protective_revision_bound(a,entry,exit_id,'SOLUSDT',0.60,72,new_time,71,old_time) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_WRONG_REMAINING_REARMED'; END IF;
 IF public.binance_bot_arm_protective_revision_bound(a,entry,exit_id,'SOLUSDT',0.59,73,new_time,71,old_time) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_WRONG_LAST_TRADE_REARMED'; END IF;
 IF public.binance_bot_arm_protective_revision_bound(a,entry,exit_id,'SOLUSDT',0.59,72,new_time + interval '1 second',71,old_time) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_WRONG_LAST_TIMESTAMP_REARMED'; END IF;
 IF public.binance_bot_arm_protective_revision_bound(a,entry,exit_id,'SOLUSDT',0.59,72,new_time,70,old_time) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_WRONG_ARM_TRADE_REARMED'; END IF;
 IF public.binance_bot_arm_protective_revision_bound(a,entry,exit_id,'SOLUSDT',0.59,72,new_time,71,old_time + interval '1 second') IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_WRONG_ARM_TIMESTAMP_REARMED'; END IF;
 IF public.binance_bot_arm_protective_revision_bound(a,entry,exit_id,'SOLUSDT',0,72,new_time,71,old_time) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_ZERO_REMAINING_REARMED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_protective_state
    WHERE reservation_id=entry AND armed_trade_id=71 AND last_trade_id=72)
 THEN RAISE EXCEPTION 'NO07_INVALID_CALL_MUTATED_ARM'; END IF;
END $test$;
-- Verify a global pending order blocks the rearm even with correct approved revision.
SAVEPOINT no07_pending;
INSERT INTO public.binance_bot_order_reservations (id,account_id,symbol,side,quantity,state)
 VALUES ('shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
 '77777777-7777-4777-8777-777777777777','BTCUSDT','BUY',1,'RESERVED');
DO $test$
BEGIN
 IF public.binance_bot_arm_protective_revision_bound(
 '77777777-7777-4777-8777-777777777777',
 'shd_77777777777777777777777777777777',
 'shd_88888888888888888888888888888888','SOLUSDT',
 0.59,72,'2026-01-02 00:00:00+00',71,'2026-01-01 00:00:00+00') IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_PENDING_ORDER_BYPASS'; END IF;
END $test$;
ROLLBACK TO SAVEPOINT no07_pending;
-- Verify a changed position is rejected; restore the exact fixture state.
SAVEPOINT no07_changed_position;
UPDATE public.binance_bot_positions SET last_trade_id=73
 WHERE account_id='77777777-7777-4777-8777-777777777777' AND symbol='SOLUSDT';
DO $test$
BEGIN
 IF public.binance_bot_arm_protective_revision_bound(
 '77777777-7777-4777-8777-777777777777',
 'shd_77777777777777777777777777777777',
 'shd_88888888888888888888888888888888','SOLUSDT',
 0.59,72,'2026-01-02 00:00:00+00',71,'2026-01-01 00:00:00+00') IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_POSITION_RACE_BYPASS'; END IF;
END $test$;
ROLLBACK TO SAVEPOINT no07_changed_position;
DO $test$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_protective_state
  WHERE reservation_id='shd_77777777777777777777777777777777'
   AND armed_trade_id=71 AND last_trade_id=72)
 THEN RAISE EXCEPTION 'NO07_DENIAL_CASE_MUTATED_STATE'; END IF;
 IF EXISTS(SELECT 1 FROM public.binance_bot_order_reservations
  WHERE state IN ('RESERVED','UNKNOWN'))
 THEN RAISE EXCEPTION 'NO07_PENDING_FIXTURE_LEAK'; END IF;
END $test$;
COMMIT;
\echo 'PASS SQL 204: wrong scope, stale approvals, pending orders and position change rejected'
