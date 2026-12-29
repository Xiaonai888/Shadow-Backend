-- REAL SQL 118 + 113 full protective SELL. No Binance network involved.
BEGIN;
INSERT INTO public.binance_bot_accounts(id) VALUES
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222');
INSERT INTO public.binance_bot_order_reservations VALUES
 ('shd_11111111111111111111111111111111','11111111-1111-4111-8111-111111111111','BTCUSDT','BUY',1,'RESERVED'),
 ('shd_22222222222222222222222222222222','11111111-1111-4111-8111-111111111111','BTCUSDT','SELL',1,'UNKNOWN');
INSERT INTO public.binance_bot_protective_drafts VALUES
 ('shd_11111111111111111111111111111111','11111111-1111-4111-8111-111111111111','BTCUSDT',100,90,120);
INSERT INTO public.binance_bot_fill_summaries VALUES
 ('shd_11111111111111111111111111111111','11111111-1111-4111-8111-111111111111',
 '{"status":"FILLED","quantity":"1","quoteQuantity":"100","tradeIds":["11"],"fees":{"BTC":"0.000000000000000000"}}'),
 ('shd_22222222222222222222222222222222','11111111-1111-4111-8111-111111111111',
 '{"status":"FILLED","quantity":"1","quoteQuantity":"110","tradeIds":["12"],"fees":{"BTC":"0.000000000000000000"}}');
INSERT INTO public.binance_bot_position_events VALUES
 ('shd_11111111111111111111111111111111','11111111-1111-4111-8111-111111111111','BTCUSDT','BUY',11,'2026-01-01 00:00:00+00',1,100,'BTC',0),
 ('shd_22222222222222222222222222222222','11111111-1111-4111-8111-111111111111','BTCUSDT','SELL',12,'2026-01-02 00:00:00+00',1,110,'BTC',0);
INSERT INTO public.binance_bot_positions VALUES
 ('11111111-1111-4111-8111-111111111111','BTCUSDT','BTC','USDT',0,12,'2026-01-02 00:00:00+00');
-- The SQL 079 release trigger must see the FULL BUY ledger before reconciliation.
UPDATE public.binance_bot_order_reservations SET state='RECONCILED'
 WHERE id='shd_11111111111111111111111111111111';
INSERT INTO public.binance_bot_protective_state
 (reservation_id,account_id,symbol,quantity,last_trade_id,last_executed_at,armed_trade_id,armed_executed_at)
 VALUES ('shd_11111111111111111111111111111111','11111111-1111-4111-8111-111111111111','BTCUSDT',1,11,'2026-01-01 00:00:00+00',11,'2026-01-01 00:00:00+00');
INSERT INTO public.binance_bot_protective_exit_claims
 (entry_reservation_id,exit_reservation_id,account_id,symbol,quantity,trigger_kind,bound_last_trade_id,bound_last_executed_at)
 VALUES ('shd_11111111111111111111111111111111','shd_22222222222222222222222222222222','11111111-1111-4111-8111-111111111111','BTCUSDT',1,'TAKE_PROFIT',11,'2026-01-01 00:00:00+00');
DO $test$
DECLARE a uuid:='11111111-1111-4111-8111-111111111111';
        wrong uuid:='22222222-2222-4222-8222-222222222222';
        sell text:='shd_22222222222222222222222222222222';
BEGIN
 IF public.binance_bot_release_and_continue_protective(wrong,sell) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'WRONG_ACCOUNT_WAS_RELEASED'; END IF;
 IF public.binance_bot_verify_full_position_order(a,sell) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'FULL_SELL_LEDGER_NOT_VERIFIED'; END IF;
 IF public.binance_bot_release_and_continue_protective(a,sell) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'FULL_SELL_ATOMIC_FAILED'; END IF;
 IF (SELECT state FROM public.binance_bot_order_reservations WHERE id=sell)<>'RECONCILED'
 THEN RAISE EXCEPTION 'FULL_SELL_NOT_RECONCILED'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.binance_bot_protective_exit_history h
  WHERE h.exit_reservation_id=sell AND h.account_id=a AND h.remaining_quantity=0
    AND h.entry_reservation_id='shd_11111111111111111111111111111111')
 THEN RAISE EXCEPTION 'CLOSED_EXIT_HISTORY_MISSING'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.binance_bot_protective_exit_claims
  WHERE exit_reservation_id=sell AND account_id=a)
 THEN RAISE EXCEPTION 'CLOSED_CLAIM_GUARD_LOST'; END IF;
 IF public.binance_bot_release_and_continue_protective(a,sell) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'FULL_SELL_REPLAY_FAILED'; END IF;
 IF (SELECT count(*) FROM public.binance_bot_protective_exit_history WHERE exit_reservation_id=sell)<>1
 THEN RAISE EXCEPTION 'DUPLICATE_FULL_SELL_HISTORY'; END IF;
END $test$;
COMMIT;
\echo 'PASS real SQL full protective SELL, immutable history, account guard and replay'
