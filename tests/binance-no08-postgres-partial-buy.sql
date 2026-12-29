-- Real SQL 194 + 195 terminal partial BUY: receipt, exact trade ledger,
-- position binding, atomically verified release, arm, and replay.
BEGIN;
INSERT INTO public.binance_bot_accounts(id) VALUES
 ('33333333-3333-4333-8333-333333333333'),
 ('44444444-4444-4444-8444-444444444444'),
 ('55555555-5555-4555-8555-555555555555');
INSERT INTO public.binance_bot_order_reservations VALUES
 ('shd_cccccccccccccccccccccccccccccccc','33333333-3333-4333-8333-333333333333','SOLUSDT','BUY',1,'UNKNOWN'),
 ('shd_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','44444444-4444-4444-8444-444444444444','AVAXUSDT','BUY',1,'UNKNOWN'),
 ('shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','55555555-5555-4555-8555-555555555555','XRPUSDT','BUY',1,'UNKNOWN');
INSERT INTO public.binance_bot_protective_drafts VALUES
 ('shd_cccccccccccccccccccccccccccccccc','33333333-3333-4333-8333-333333333333','SOLUSDT',100,90,120),
 ('shd_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','44444444-4444-4444-8444-444444444444','AVAXUSDT',100,90,120),
 ('shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','55555555-5555-4555-8555-555555555555','XRPUSDT',100,90,120);
INSERT INTO public.binance_bot_fill_summaries VALUES
 ('shd_cccccccccccccccccccccccccccccccc','33333333-3333-4333-8333-333333333333',
 '{"status":"CANCELED","quantity":"0.5","quoteQuantity":"50","tradeIds":["31"],"fees":{"SOL":"0.005000000000000000"}}'),
 ('shd_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','44444444-4444-4444-8444-444444444444',
 '{"status":"EXPIRED","quantity":"0.5","quoteQuantity":"50","tradeIds":["41"],"fees":{"AVAX":"0.005000000000000000"}}'),
 ('shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','55555555-5555-4555-8555-555555555555',
 '{"status":"CANCELED","quantity":"0.5","quoteQuantity":"50","tradeIds":["wrong"],"fees":{"XRP":"0.005000000000000000"}}');
INSERT INTO public.binance_bot_positions VALUES
 ('33333333-3333-4333-8333-333333333333','SOLUSDT','SOL','USDT',0.495,31,'2026-01-02 00:00:00+00'),
 ('44444444-4444-4444-8444-444444444444','AVAXUSDT','AVAX','USDT',0.495,41,'2026-01-02 00:00:00+00'),
 ('55555555-5555-4555-8555-555555555555','XRPUSDT','XRP','USDT',0.495,51,'2026-01-02 00:00:00+00');
INSERT INTO public.binance_bot_position_events VALUES
 ('shd_cccccccccccccccccccccccccccccccc','33333333-3333-4333-8333-333333333333','SOLUSDT','BUY',31,'2026-01-02 00:00:00+00',0.5,50,'SOL',0.005),
 ('shd_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','44444444-4444-4444-8444-444444444444','AVAXUSDT','BUY',41,'2026-01-02 00:00:00+00',0.5,50,'AVAX',0.005),
 ('shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','55555555-5555-4555-8555-555555555555','XRPUSDT','BUY',51,'2026-01-02 00:00:00+00',0.5,50,'XRP',0.005);
-- Conflict for the second partial creates an arm failure after receipt insert.
INSERT INTO public.binance_bot_protective_exit_claims VALUES
 ('shd_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','44444444-4444-4444-8444-444444444444','AVAXUSDT','shd_99999999999999999999999999999999');
DO $test$
DECLARE a uuid:='33333333-3333-4333-8333-333333333333';
        b uuid:='44444444-4444-4444-8444-444444444444';
        c uuid:='55555555-5555-4555-8555-555555555555';
        good text:='shd_cccccccccccccccccccccccccccccccc';
        blocked text:='shd_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
        invalid text:='shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
BEGIN
 IF public.binance_bot_verify_terminal_partial_ledger(a,good) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'PARTIAL_PRECHECK_FAILED'; END IF;
 IF public.binance_bot_verify_full_position_order(a,good) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'PARTIAL_IN_FULL_FILL_PATH'; END IF;
 IF public.binance_bot_verify_terminal_partial_ledger(c,invalid) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'WRONG_TRADE_IDS_ACCEPTED'; END IF;
 IF public.binance_bot_settle_partial_buy(c,invalid) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'MISMATCH_SETTLED'; END IF;
 IF public.binance_bot_settle_partial_buy(b,good) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'WRONG_ACCOUNT_SETTLED'; END IF;
 -- Expected exception is a nested subtransaction: receipt, release and bind
 -- must all roll back, without falling back to a plain release.
 BEGIN
   PERFORM public.binance_bot_settle_partial_buy(b,blocked);
   RAISE EXCEPTION 'EXPECTED_PARTIAL_ARM_EXCEPTION';
 EXCEPTION WHEN OTHERS THEN
   IF SQLERRM <> 'PARTIAL_ARM_FAILED' THEN RAISE; END IF;
 END;
 IF (SELECT state FROM public.binance_bot_order_reservations WHERE id=blocked)<>'UNKNOWN'
 OR EXISTS(SELECT 1 FROM public.binance_bot_partial_buy_settlements WHERE reservation_id=blocked)
 OR EXISTS(SELECT 1 FROM public.binance_bot_protective_state WHERE reservation_id=blocked)
 THEN RAISE EXCEPTION 'PARTIAL_TRANSACTION_NOT_ROLLED_BACK'; END IF;
 -- Clean unresolved negative fixtures before arming successful partial BUY.
 DELETE FROM public.binance_bot_protective_exit_claims WHERE entry_reservation_id=blocked;
 DELETE FROM public.binance_bot_position_events WHERE reservation_id IN (blocked,invalid);
 DELETE FROM public.binance_bot_positions WHERE account_id IN (b,c);
 DELETE FROM public.binance_bot_fill_summaries WHERE reservation_id IN (blocked,invalid);
 DELETE FROM public.binance_bot_protective_drafts WHERE reservation_id IN (blocked,invalid);
 DELETE FROM public.binance_bot_order_reservations WHERE id IN (blocked,invalid);
 IF public.binance_bot_settle_partial_buy(a,good) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'PARTIAL_BUY_NOT_SETTLED'; END IF;
 IF (SELECT state FROM public.binance_bot_order_reservations WHERE id=good)<>'RECONCILED'
 THEN RAISE EXCEPTION 'PARTIAL_BUY_NOT_RECONCILED'; END IF;
 IF public.binance_bot_verify_settled_partial_buy(a,good) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'PARTIAL_RECEIPT_NOT_VERIFIED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_protective_state
  WHERE reservation_id=good AND account_id=a AND quantity=0.495
  AND last_trade_id=31 AND armed_trade_id=31 AND armed_executed_at=last_executed_at)
 THEN RAISE EXCEPTION 'PARTIAL_PROTECTION_NOT_ARMED'; END IF;
 IF public.binance_bot_settle_partial_buy(a,good) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'PARTIAL_REPLAY_FAILED'; END IF;
 IF (SELECT count(*) FROM public.binance_bot_partial_buy_settlements WHERE reservation_id=good)<>1
 THEN RAISE EXCEPTION 'DUPLICATE_PARTIAL_RECEIPT'; END IF;
 IF has_function_privilege('service_role','public.binance_bot_settle_partial_buy(uuid,text)','EXECUTE')
 OR has_function_privilege('anon','public.binance_bot_settle_partial_buy(uuid,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.binance_bot_settle_partial_buy(uuid,text)','EXECUTE')
 THEN RAISE EXCEPTION 'PARTIAL_SETTLEMENT_PERMISSION_OPEN'; END IF;
END $test$;
COMMIT;
\echo 'PASS real SQL partial BUY ledger, receipt, rearm, failure rollback, role deny and replay'
