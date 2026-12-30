-- One approved, exact revision can re-arm via real SQL 204 (owner-only isolated fixture).
BEGIN;
DO $test$
DECLARE a uuid := '77777777-7777-4777-8777-777777777777';
        entry text := 'shd_77777777777777777777777777777777';
        exit_id text := 'shd_88888888888888888888888888888888';
        before_history bigint;
BEGIN
 SELECT count(*) INTO before_history FROM public.binance_bot_protective_exit_history
  WHERE exit_reservation_id=exit_id;
 IF before_history<>1 THEN RAISE EXCEPTION 'NO07_EXPECTED_EXACTLY_ONE_HISTORY'; END IF;
 IF public.binance_bot_arm_protective_revision_bound(
    a,entry,exit_id,'SOLUSDT',0.59,72,
    '2026-01-02 00:00:00+00',71,'2026-01-01 00:00:00+00') IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'NO07_VALID_BOUND_REARM_DENIED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_protective_state
   WHERE reservation_id=entry AND account_id=a AND symbol='SOLUSDT'
   AND quantity=0.59 AND last_trade_id=72 AND armed_trade_id=72
   AND last_executed_at='2026-01-02 00:00:00+00'
   AND armed_executed_at='2026-01-02 00:00:00+00')
 THEN RAISE EXCEPTION 'NO07_VALID_REARM_REVISION_MISMATCH'; END IF;
 -- Old approval cannot be replayed after atomic transition.
 IF public.binance_bot_arm_protective_revision_bound(
    a,entry,exit_id,'SOLUSDT',0.59,72,
    '2026-01-02 00:00:00+00',71,'2026-01-01 00:00:00+00') IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'NO07_OLD_APPROVAL_REPLAY_ACCEPTED'; END IF;
 IF (SELECT count(*) FROM public.binance_bot_protective_exit_history
    WHERE exit_reservation_id=exit_id) <> before_history
 THEN RAISE EXCEPTION 'NO07_EXIT_HISTORY_DUPLICATED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_partial_sell_settlements
   WHERE reservation_id=exit_id AND account_id=a AND remaining_quantity=0.59)
 THEN RAISE EXCEPTION 'NO07_SELL_RECEIPT_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_claims
   WHERE entry_reservation_id=entry)
 THEN RAISE EXCEPTION 'NO07_OLD_CLAIM_RECREATED'; END IF;
 IF (SELECT state FROM public.binance_bot_order_reservations WHERE id=exit_id)<>'RECONCILED'
 THEN RAISE EXCEPTION 'NO07_SELL_ORDER_REGRESSED'; END IF;
 IF public.binance_bot_verify_settled_partial_sell(a,exit_id) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'NO07_HISTORY_VERIFIER_REGRESSED_AFTER_REARM'; END IF;
END $test$;
COMMIT;
\echo 'PASS exact revision re-armed once, replay blocked, history+receipt immutable'
