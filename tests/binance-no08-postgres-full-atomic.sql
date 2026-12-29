-- Real SQL 075 + 079 + 101 + 114 + 118 + 194 + 195, no mocked BUY RPC.
-- Each deliberate failure must leave the original reservation unresolved.
BEGIN;
INSERT INTO public.binance_bot_accounts(id) VALUES
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222');
INSERT INTO public.binance_bot_active_account VALUES
 (true,'11111111-1111-4111-8111-111111111111');
INSERT INTO public.binance_bot_order_reservations VALUES
 ('shd_ffffffffffffffffffffffffffffffff','11111111-1111-4111-8111-111111111111','BTCUSDT','BUY',1,'UNKNOWN'),
 ('shd_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee','22222222-2222-4222-8222-222222222222','ETHUSDT','BUY',1,'UNKNOWN');
INSERT INTO public.binance_bot_protective_drafts VALUES
 ('shd_ffffffffffffffffffffffffffffffff','11111111-1111-4111-8111-111111111111','BTCUSDT',100,90,120),
 ('shd_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee','22222222-2222-4222-8222-222222222222','ETHUSDT',200,180,240);
INSERT INTO public.binance_bot_fill_summaries VALUES
 ('shd_ffffffffffffffffffffffffffffffff','11111111-1111-4111-8111-111111111111',
  '{"status":"FILLED","quantity":"1","quoteQuantity":"100","tradeIds":["11"],"fees":{"BTC":"0.010000000000000000"}}'),
 ('shd_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee','22222222-2222-4222-8222-222222222222',
  '{"status":"FILLED","quantity":"1","quoteQuantity":"200","tradeIds":["21"],"fees":{"ETH":"0.020000000000000000"}}');
INSERT INTO public.binance_bot_positions VALUES
 ('11111111-1111-4111-8111-111111111111','BTCUSDT','BTC','USDT',0.99,11,'2026-01-01 00:00:00+00'),
 ('22222222-2222-4222-8222-222222222222','ETHUSDT','ETH','USDT',0.98,21,'2026-01-01 00:00:00+00');
INSERT INTO public.binance_bot_position_events VALUES
 ('shd_ffffffffffffffffffffffffffffffff','11111111-1111-4111-8111-111111111111','BTCUSDT','BUY',11,'2026-01-01 00:00:00+00',1,100,'BTC',0.01),
 ('shd_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee','22222222-2222-4222-8222-222222222222','ETHUSDT','BUY',21,'2026-01-01 00:00:00+00',1,200,'ETH',0.02);
-- Conflicting claim blocks protective arm AFTER a verified release attempt.
INSERT INTO public.binance_bot_protective_exit_claims VALUES
 ('shd_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee','22222222-2222-4222-8222-222222222222','ETHUSDT','shd_dddddddddddddddddddddddddddddddd');
DO $test$
DECLARE a uuid:='11111111-1111-4111-8111-111111111111';
        b uuid:='22222222-2222-4222-8222-222222222222';
        good text:='shd_ffffffffffffffffffffffffffffffff';
        blocked text:='shd_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
BEGIN
 IF public.binance_bot_verify_full_position_order(a,good) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'FULL_EVIDENCE_NOT_VERIFIED'; END IF;
 IF public.binance_bot_release_and_continue_protective(b,good) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'WRONG_ACCOUNT_ACCEPTED'; END IF;
 -- The failed arm must roll back release and newly inserted protective state.
 BEGIN
   PERFORM public.binance_bot_release_and_continue_protective(b,blocked);
   RAISE EXCEPTION 'EXPECTED_PROTECTIVE_ARM_EXCEPTION';
 EXCEPTION WHEN OTHERS THEN
   IF SQLERRM <> 'PROTECTIVE_ARM_FAILED' THEN RAISE; END IF;
 END;
 IF (SELECT state FROM public.binance_bot_order_reservations WHERE id=blocked)<>'UNKNOWN'
 THEN RAISE EXCEPTION 'RELEASE_NOT_ROLLED_BACK'; END IF;
 IF EXISTS(SELECT 1 FROM public.binance_bot_protective_state WHERE reservation_id=blocked)
 THEN RAISE EXCEPTION 'BIND_NOT_ROLLED_BACK'; END IF;
 -- Remove synthetic conflicting case so global unresolved-order protection
 -- can arm the genuine, independent verified BUY.
 DELETE FROM public.binance_bot_protective_exit_claims WHERE entry_reservation_id=blocked;
 DELETE FROM public.binance_bot_position_events WHERE reservation_id=blocked;
 DELETE FROM public.binance_bot_positions WHERE account_id=b;
 DELETE FROM public.binance_bot_fill_summaries WHERE reservation_id=blocked;
 DELETE FROM public.binance_bot_protective_drafts WHERE reservation_id=blocked;
 DELETE FROM public.binance_bot_order_reservations WHERE id=blocked;
 IF public.binance_bot_release_and_continue_protective(a,good) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'ATOMIC_FULL_BUY_FAILED'; END IF;
 IF (SELECT state FROM public.binance_bot_order_reservations WHERE id=good)<>'RECONCILED'
 THEN RAISE EXCEPTION 'FULL_RELEASE_NOT_RECONCILED'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.binance_bot_protective_state
  WHERE reservation_id=good AND account_id=a AND symbol='BTCUSDT'
  AND quantity=0.99 AND last_trade_id=11 AND armed_trade_id=11
  AND armed_executed_at=last_executed_at)
 THEN RAISE EXCEPTION 'FULL_BUY_NOT_PROTECTED'; END IF;
 IF public.binance_bot_release_and_continue_protective(a,good) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'REPLAY_NOT_IDEMPOTENT'; END IF;
 IF EXISTS (SELECT 1 FROM public.binance_bot_partial_buy_settlements)
 THEN RAISE EXCEPTION 'UNEXPECTED_PARTIAL_RECEIPT'; END IF;
END $test$;
COMMIT;
\echo 'PASS real SQL full BUY atomic release, arm, replay, rollback and account scope'
