-- REAL SQL 194/195/196/198/199 partial SELL. Rollback on history failure.
BEGIN;
INSERT INTO public.binance_bot_accounts(id) VALUES
 ('33333333-3333-4333-8333-333333333333'),
 ('44444444-4444-4444-8444-444444444444');
INSERT INTO public.binance_bot_order_reservations VALUES
 ('shd_33333333333333333333333333333333','33333333-3333-4333-8333-333333333333','SOLUSDT','BUY',1,'RESERVED'),
 ('shd_44444444444444444444444444444444','33333333-3333-4333-8333-333333333333','SOLUSDT','SELL',1,'UNKNOWN'),
 ('shd_55555555555555555555555555555555','44444444-4444-4444-8444-444444444444','AVAXUSDT','BUY',1,'RESERVED'),
 ('shd_66666666666666666666666666666666','44444444-4444-4444-8444-444444444444','AVAXUSDT','SELL',1,'UNKNOWN');
INSERT INTO public.binance_bot_protective_drafts VALUES
 ('shd_33333333333333333333333333333333','33333333-3333-4333-8333-333333333333','SOLUSDT',100,90,120),
 ('shd_55555555555555555555555555555555','44444444-4444-4444-8444-444444444444','AVAXUSDT',100,90,120);
INSERT INTO public.binance_bot_fill_summaries VALUES
 ('shd_33333333333333333333333333333333','33333333-3333-4333-8333-333333333333',
 '{"status":"FILLED","quantity":"1","quoteQuantity":"100","tradeIds":["31"],"fees":{"SOL":"0.000000000000000000"}}'),
 ('shd_44444444444444444444444444444444','33333333-3333-4333-8333-333333333333',
 '{"status":"CANCELED","quantity":"0.4","quoteQuantity":"40","tradeIds":["32"],"fees":{"SOL":"0.010000000000000000"}}'),
 ('shd_55555555555555555555555555555555','44444444-4444-4444-8444-444444444444',
 '{"status":"FILLED","quantity":"1","quoteQuantity":"100","tradeIds":["41"],"fees":{"AVAX":"0.000000000000000000"}}'),
 ('shd_66666666666666666666666666666666','44444444-4444-4444-8444-444444444444',
 '{"status":"EXPIRED","quantity":"0.3","quoteQuantity":"30","tradeIds":["42"],"fees":{"AVAX":"0.000000000000000000"}}');
INSERT INTO public.binance_bot_position_events VALUES
 ('shd_33333333333333333333333333333333','33333333-3333-4333-8333-333333333333','SOLUSDT','BUY',31,'2026-01-01 00:00:00+00',1,100,'SOL',0),
 ('shd_44444444444444444444444444444444','33333333-3333-4333-8333-333333333333','SOLUSDT','SELL',32,'2026-01-02 00:00:00+00',0.4,40,'SOL',0.01),
 ('shd_55555555555555555555555555555555','44444444-4444-4444-8444-444444444444','AVAXUSDT','BUY',41,'2026-01-01 00:00:00+00',1,100,'AVAX',0),
 ('shd_66666666666666666666666666666666','44444444-4444-4444-8444-444444444444','AVAXUSDT','SELL',42,'2026-01-02 00:00:00+00',0.3,30,'AVAX',0);
INSERT INTO public.binance_bot_positions VALUES
 ('33333333-3333-4333-8333-333333333333','SOLUSDT','SOL','USDT',0.59,32,'2026-01-02 00:00:00+00'),
 ('44444444-4444-4444-8444-444444444444','AVAXUSDT','AVAX','USDT',0.7,42,'2026-01-02 00:00:00+00');
-- Reconcile historical BUYs only after full-fill evidence is inserted.
UPDATE public.binance_bot_order_reservations SET state='RECONCILED'
 WHERE id IN ('shd_33333333333333333333333333333333',
              'shd_55555555555555555555555555555555');
INSERT INTO public.binance_bot_protective_state
 (reservation_id,account_id,symbol,quantity,last_trade_id,last_executed_at,armed_trade_id,armed_executed_at) VALUES
 ('shd_33333333333333333333333333333333','33333333-3333-4333-8333-333333333333','SOLUSDT',1,31,'2026-01-01 00:00:00+00',31,'2026-01-01 00:00:00+00'),
 ('shd_55555555555555555555555555555555','44444444-4444-4444-8444-444444444444','AVAXUSDT',1,41,'2026-01-01 00:00:00+00',41,'2026-01-01 00:00:00+00');
INSERT INTO public.binance_bot_protective_exit_claims
 (entry_reservation_id,exit_reservation_id,account_id,symbol,quantity,trigger_kind,bound_last_trade_id,bound_last_executed_at) VALUES
 ('shd_33333333333333333333333333333333','shd_44444444444444444444444444444444','33333333-3333-4333-8333-333333333333','SOLUSDT',1,'STOP_LOSS',31,'2026-01-01 00:00:00+00'),
 ('shd_55555555555555555555555555555555','shd_66666666666666666666666666666666','44444444-4444-4444-8444-444444444444','AVAXUSDT',1,'STOP_LOSS',41,'2026-01-01 00:00:00+00');
-- Force the very last history write to fail for the second SELL. The receipt,
-- release and partial rebind must all roll back together, without a fallback.
CREATE FUNCTION public.no07_test_history_failure() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'NO07_FORCED_HISTORY_FAILURE'; END $$;
CREATE TRIGGER no07_test_history_failure BEFORE INSERT ON public.binance_bot_protective_exit_history
FOR EACH ROW WHEN (NEW.exit_reservation_id='shd_66666666666666666666666666666666')
EXECUTE FUNCTION public.no07_test_history_failure();
DO $test$
DECLARE a uuid:='33333333-3333-4333-8333-333333333333';
        b uuid:='44444444-4444-4444-8444-444444444444';
        good text:='shd_44444444444444444444444444444444';
        broken text:='shd_66666666666666666666666666666666';
BEGIN
 IF public.binance_bot_verify_terminal_partial_ledger(a,good) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'PARTIAL_SELL_EVIDENCE_INVALID'; END IF;
 IF public.binance_bot_settle_terminal_partial(a,good) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'PARTIAL_SELL_NOT_SETTLED'; END IF;
 IF (SELECT state FROM public.binance_bot_order_reservations WHERE id=good)<>'RECONCILED'
 THEN RAISE EXCEPTION 'PARTIAL_SELL_NOT_RECONCILED'; END IF;
 IF public.binance_bot_verify_settled_partial_sell(a,good) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'HISTORICAL_SELL_RECEIPT_INVALID'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_partial_sell_settlements
   WHERE reservation_id=good AND account_id=a AND remaining_quantity=0.59)
 THEN RAISE EXCEPTION 'PARTIAL_SELL_RECEIPT_MISSING'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_history
  WHERE exit_reservation_id=good AND account_id=a AND remaining_quantity=0.59)
 THEN RAISE EXCEPTION 'PARTIAL_SELL_HISTORY_MISSING'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.binance_bot_protective_state
  WHERE reservation_id='shd_33333333333333333333333333333333'
   AND quantity=0.59 AND last_trade_id=32 AND armed_trade_id=31)
 THEN RAISE EXCEPTION 'PARTIAL_EXIT_WAS_UNSAFELY_REARMED'; END IF;
 IF EXISTS (SELECT 1 FROM public.binance_bot_protective_exit_claims WHERE exit_reservation_id=good)
 THEN RAISE EXCEPTION 'PARTIAL_EXIT_CLAIM_NOT_RELEASED'; END IF;
 -- SQL 199 dispatch is one shot and rejects a reconciled reservation on replay.
 IF public.binance_bot_settle_terminal_partial(a,good) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'DUPLICATE_PARTIAL_DISPATCH_ACCEPTED'; END IF;
 IF public.binance_bot_settle_terminal_partial(b,good) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'CROSS_ACCOUNT_DISPATCH_ACCEPTED'; END IF;
 BEGIN
  PERFORM public.binance_bot_settle_terminal_partial(b,broken);
  RAISE EXCEPTION 'EXPECTED_SELL_HISTORY_EXCEPTION';
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM <> 'NO07_FORCED_HISTORY_FAILURE' THEN RAISE; END IF;
 END;
 IF (SELECT state FROM public.binance_bot_order_reservations WHERE id=broken)<>'UNKNOWN'
  OR EXISTS(SELECT 1 FROM public.binance_bot_partial_sell_settlements WHERE reservation_id=broken)
  OR EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_history WHERE exit_reservation_id=broken)
  OR NOT EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_claims WHERE exit_reservation_id=broken)
 THEN RAISE EXCEPTION 'PARTIAL_SELL_TRANSACTION_NOT_ROLLED_BACK'; END IF;
 IF has_function_privilege('service_role','public.binance_bot_settle_terminal_partial(uuid,text)','EXECUTE')
  OR has_function_privilege('anon','public.binance_bot_settle_terminal_partial(uuid,text)','EXECUTE')
  OR has_function_privilege('authenticated','public.binance_bot_settle_terminal_partial(uuid,text)','EXECUTE')
 THEN RAISE EXCEPTION 'PARTIAL_SELL_DISPATCH_PERMISSION_OPEN'; END IF;
END $test$;
COMMIT;
\echo 'PASS real SQL partial SELL, remaining position, history, rearm fence and atomic rollback'
