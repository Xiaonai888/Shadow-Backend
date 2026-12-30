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
 ('shd_88888888888888888888888888888888','77777777-7777-4777-8777-777777777777','SOLUSDT','SELL',1,'RESERVED');
INSERT INTO public.binance_bot_protective_drafts
 (reservation_id,account_id,symbol,entry_price,stop_price,target_price)
 VALUES ('shd_77777777777777777777777777777777',
 '77777777-7777-4777-8777-777777777777','SOLUSDT',100,90,120);
INSERT INTO public.binance_bot_fill_summaries VALUES ('shd_77777777777777777777777777777777','77777777-7777-4777-8777-777777777777','{"status":"FILLED","quantity":"1","quoteQuantity":"100","tradeIds":["71"],"fees":{"SOL":"0.000000000000000000"}}');
INSERT INTO public.binance_bot_position_events VALUES ('shd_77777777777777777777777777777777','77777777-7777-4777-8777-777777777777','SOLUSDT','BUY',71,now(),1,100,'SOL',0);
INSERT INTO public.binance_bot_positions VALUES ('77777777-7777-4777-8777-777777777777','SOLUSDT','SOL','USDT',1,71,now());
-- SQL 079 checks actual full-fill BUY evidence when transitioning to RECONCILED.
UPDATE public.binance_bot_order_reservations SET state='RECONCILED'
 WHERE id='shd_77777777777777777777777777777777';
INSERT INTO public.binance_bot_protective_state
 (reservation_id,account_id,symbol,quantity,last_trade_id,last_executed_at,armed_trade_id,armed_executed_at)
 VALUES ('shd_77777777777777777777777777777777',
  '77777777-7777-4777-8777-777777777777','SOLUSDT',1,71,
  now(),71,now());
INSERT INTO public.binance_bot_protective_exit_claims
 (entry_reservation_id,exit_reservation_id,account_id,symbol,quantity,trigger_kind,
  bound_last_trade_id,bound_last_executed_at)
 VALUES ('shd_77777777777777777777777777777777',
 'shd_88888888888888888888888888888888',
 '77777777-7777-4777-8777-777777777777','SOLUSDT',1,'STOP_LOSS',71,now());

ALTER TABLE public.binance_bot_positions ADD COLUMN cost_quote numeric DEFAULT 100;
ALTER TABLE public.binance_bot_position_events ADD COLUMN realized_pnl_quote numeric DEFAULT 0;
COMMIT;
