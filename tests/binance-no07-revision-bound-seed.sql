-- Stage 218 / PRIVATE FIXTURE ONLY. Never run against Supabase or production.
-- Create a real partial SELL using the actual SQL 199 transactional dispatcher.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'shadow_binance_no07_fixture'
    OR current_user<>'shadow_no07_fixture_owner'
    OR to_regprocedure('public.binance_bot_arm_protective_revision_bound(uuid,text,text,text,numeric,numeric,timestamptz,numeric,timestamptz)') IS NULL
 THEN RAISE EXCEPTION 'NO07_REVISION_BOUND_PRIVATE_FIXTURE_REQUIRED'; END IF;
END $guard$;
INSERT INTO public.binance_bot_accounts(id)
 VALUES ('77777777-7777-4777-8777-777777777777');
INSERT INTO public.binance_bot_active_account(singleton,account_id)
 VALUES (true,'77777777-7777-4777-8777-777777777777');
INSERT INTO public.binance_bot_order_reservations
 (id,account_id,symbol,side,quantity,state) VALUES
 ('shd_77777777777777777777777777777777','77777777-7777-4777-8777-777777777777','SOLUSDT','BUY',1,'RESERVED'),
 ('shd_88888888888888888888888888888888','77777777-7777-4777-8777-777777777777','SOLUSDT','SELL',1,'UNKNOWN');
INSERT INTO public.binance_bot_protective_drafts
 (reservation_id,account_id,symbol,entry_price,stop_price,target_price)
 VALUES ('shd_77777777777777777777777777777777',
 '77777777-7777-4777-8777-777777777777','SOLUSDT',100,90,120);
INSERT INTO public.binance_bot_fill_summaries (reservation_id,account_id,summary)
 VALUES
 ('shd_77777777777777777777777777777777',
  '77777777-7777-4777-8777-777777777777',
  '{"status":"FILLED","quantity":"1","quoteQuantity":"100","tradeIds":["71"],"fees":{"SOL":"0.000000000000000000"}}'),
 ('shd_88888888888888888888888888888888',
  '77777777-7777-4777-8777-777777777777',
  '{"status":"CANCELED","quantity":"0.4","quoteQuantity":"40","tradeIds":["72"],"fees":{"SOL":"0.010000000000000000"}}');
INSERT INTO public.binance_bot_position_events
 (reservation_id,account_id,symbol,side,trade_id,executed_at,quantity,quote_quantity,commission_asset,commission)
 VALUES
 ('shd_77777777777777777777777777777777',
  '77777777-7777-4777-8777-777777777777','SOLUSDT','BUY',71,'2026-01-01 00:00:00+00',1,100,'SOL',0),
 ('shd_88888888888888888888888888888888',
  '77777777-7777-4777-8777-777777777777','SOLUSDT','SELL',72,'2026-01-02 00:00:00+00',0.4,40,'SOL',0.01);
INSERT INTO public.binance_bot_positions
 (account_id,symbol,base_asset,quote_asset,quantity,last_trade_id,last_executed_at)
 VALUES ('77777777-7777-4777-8777-777777777777','SOLUSDT','SOL','USDT',0.59,72,'2026-01-02 00:00:00+00');
-- SQL 079 checks actual full-fill BUY evidence when transitioning to RECONCILED.
UPDATE public.binance_bot_order_reservations SET state='RECONCILED'
 WHERE id='shd_77777777777777777777777777777777';
INSERT INTO public.binance_bot_protective_state
 (reservation_id,account_id,symbol,quantity,last_trade_id,last_executed_at,armed_trade_id,armed_executed_at)
 VALUES ('shd_77777777777777777777777777777777',
  '77777777-7777-4777-8777-777777777777','SOLUSDT',1,71,
  '2026-01-01 00:00:00+00',71,'2026-01-01 00:00:00+00');
INSERT INTO public.binance_bot_protective_exit_claims
 (entry_reservation_id,exit_reservation_id,account_id,symbol,quantity,trigger_kind,
  bound_last_trade_id,bound_last_executed_at)
 VALUES ('shd_77777777777777777777777777777777',
 'shd_88888888888888888888888888888888',
 '77777777-7777-4777-8777-777777777777','SOLUSDT',1,'STOP_LOSS',71,'2026-01-01 00:00:00+00');
DO $test$
DECLARE account uuid := '77777777-7777-4777-8777-777777777777';
        exit_id text := 'shd_88888888888888888888888888888888';
BEGIN
 IF public.binance_bot_verify_terminal_partial_ledger(account,exit_id) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'NO07_SEED_LEDGER_UNVERIFIED'; END IF;
 IF public.binance_bot_settle_terminal_partial(account,exit_id) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'NO07_SEED_PARTIAL_SETTLEMENT_FAILED'; END IF;
 IF public.binance_bot_verify_settled_partial_sell(account,exit_id) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'NO07_SEED_SETTLED_HISTORY_NOT_VERIFIED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_protective_state
  WHERE reservation_id='shd_77777777777777777777777777777777'
   AND account_id=account AND quantity=0.59 AND last_trade_id=72
   AND armed_trade_id=71)
 THEN RAISE EXCEPTION 'NO07_SEED_PARTIAL_REVISION_NOT_HELD'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.binance_bot_protective_exit_history
  WHERE exit_reservation_id=exit_id AND remaining_quantity=0.59)
 THEN RAISE EXCEPTION 'NO07_SEED_EXIT_HISTORY_MISSING'; END IF;
END $test$;
COMMIT;
\echo 'PASS private partial SELL fixture, real SQL settlement and stale arm'
