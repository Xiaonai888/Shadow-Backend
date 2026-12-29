-- Private fixture only. Run after existing BUY tests. Real SQL 192/193;
-- risk state is synthetic, not a test of production risk calculation.
DO $$ BEGIN
 IF current_database() <> 'shadow_binance_no08_fixture' OR current_user <> 'shadow_no08_fixture_owner' THEN RAISE EXCEPTION 'PRIVATE_FIXTURE_ONLY'; END IF;
END $$;
ALTER TABLE public.binance_bot_order_reservations ADD COLUMN order_type text, ADD COLUMN limit_price numeric, ADD COLUMN reserved_quote numeric;
CREATE TABLE public.fixture_dispatch_risk(enabled boolean, pending boolean, pnl numeric);
INSERT INTO public.fixture_dispatch_risk VALUES(true,true,0);
CREATE FUNCTION public.binance_bot_demo_risk_state(uuid,text) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('enabled',enabled,'pending',pending,'dailyPnl',pnl,'maxDailyLoss',10) FROM public.fixture_dispatch_risk $$;
\ir ../sql/192_demo_dispatch_claim_STAGING.sql
\ir ../sql/193_demo_limit_dispatch_authorization_STAGING.sql
BEGIN;
INSERT INTO public.binance_bot_accounts(id) VALUES('66666666-6666-4666-8666-666666666666');
INSERT INTO public.binance_bot_active_account VALUES(true,'66666666-6666-4666-8666-666666666666') ON CONFLICT(singleton) DO UPDATE SET account_id=excluded.account_id;
INSERT INTO public.binance_bot_order_reservations(id,account_id,symbol,side,quantity,state,order_type,limit_price,reserved_quote) VALUES('shd_66666666666666666666666666666666','66666666-6666-4666-8666-666666666666','BTCUSDT','BUY',1,'RESERVED','LIMIT',100,100);
INSERT INTO public.binance_bot_protective_drafts VALUES('shd_66666666666666666666666666666666','66666666-6666-4666-8666-666666666666','BTCUSDT',100,90,120);
DO $$ DECLARE a uuid:='66666666-6666-4666-8666-666666666666'; i text:='shd_66666666666666666666666666666666'; role_name text; BEGIN
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
 IF has_function_privilege(role_name,'public.binance_bot_authorize_demo_limit_dispatch(uuid,text,text,numeric,numeric,numeric,numeric,numeric)','EXECUTE') THEN RAISE EXCEPTION 'AUTH_PERMISSION_OPEN'; END IF;
 END LOOP;
 IF public.binance_bot_authorize_demo_limit_dispatch(a,i,'BTCUSDT',2,100,200,90,120) IS DISTINCT FROM false THEN RAISE EXCEPTION 'WRONG_QUANTITY'; END IF;

 -- Every denial below must leave the permanent claim table EMPTY.
 IF public.binance_bot_authorize_demo_limit_dispatch('77777777-7777-4777-8777-777777777777',i,'BTCUSDT',1,100,100,90,120) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'WRONG_ACCOUNT_AUTHORIZED'; END IF;
 IF public.binance_bot_authorize_demo_limit_dispatch(a,i,'ETHUSDT',1,100,100,90,120) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'WRONG_MARKET_AUTHORIZED'; END IF;
 IF public.binance_bot_authorize_demo_limit_dispatch(a,i,'BTCUSDT',1,101,101,90,120) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'WRONG_PRICE_AUTHORIZED'; END IF;
 IF public.binance_bot_authorize_demo_limit_dispatch(a,i,'BTCUSDT',1,100,99,90,120) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'UNDER_RESERVED_AUTHORIZED'; END IF;
 IF public.binance_bot_authorize_demo_limit_dispatch(a,i,'BTCUSDT',1,100,101,90,120) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'RESERVED_QUOTE_MISMATCH_AUTHORIZED'; END IF;
 IF public.binance_bot_authorize_demo_limit_dispatch(a,i,'BTCUSDT',1,100,100,91,120) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'WRONG_STOP_AUTHORIZED'; END IF;
 IF public.binance_bot_authorize_demo_limit_dispatch(a,i,'BTCUSDT',1,100,100,90,121) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'WRONG_TARGET_AUTHORIZED'; END IF;
 IF public.binance_bot_authorize_demo_limit_dispatch(a,'bad','BTCUSDT',1,100,100,90,120) IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'INVALID_ID_AUTHORIZED'; END IF;
 IF EXISTS(SELECT 1 FROM public.binance_bot_demo_dispatch_claim WHERE order_id=i)
 THEN RAISE EXCEPTION 'DENIED_REQUEST_CREATED_CLAIM'; END IF;
 UPDATE public.fixture_dispatch_risk SET enabled=false;
 IF public.binance_bot_authorize_demo_limit_dispatch(a,i,'BTCUSDT',1,100,100,90,120) IS DISTINCT FROM false THEN RAISE EXCEPTION 'DISABLED_ACCEPTED'; END IF;
 UPDATE public.fixture_dispatch_risk SET enabled=true,pending=false;
 IF public.binance_bot_authorize_demo_limit_dispatch(a,i,'BTCUSDT',1,100,100,90,120) IS DISTINCT FROM false THEN RAISE EXCEPTION 'PENDING_DISABLED_ACCEPTED'; END IF;
 UPDATE public.fixture_dispatch_risk SET pending=true,pnl=-10;
 IF public.binance_bot_authorize_demo_limit_dispatch(a,i,'BTCUSDT',1,100,100,90,120) IS DISTINCT FROM false THEN RAISE EXCEPTION 'LOSS_LIMIT_ACCEPTED'; END IF;
 UPDATE public.fixture_dispatch_risk SET pnl=0;
 IF EXISTS(SELECT 1 FROM public.binance_bot_demo_dispatch_claim WHERE order_id=i) THEN RAISE EXCEPTION 'PREMATURE_CLAIM'; END IF;
 IF public.binance_bot_authorize_demo_limit_dispatch(a,i,'BTCUSDT',1,100,100,90,120) IS DISTINCT FROM true THEN RAISE EXCEPTION 'VALID_AUTH_FAILED'; END IF;
END $$;
COMMIT;
-- Separate transaction verifies durable claim, not process-local state.
DO $$ BEGIN
 IF public.binance_bot_authorize_demo_limit_dispatch('66666666-6666-4666-8666-666666666666','shd_66666666666666666666666666666666','BTCUSDT',1,100,100,90,120) IS DISTINCT FROM false THEN RAISE EXCEPTION 'DUPLICATE_AUTH'; END IF;
 IF (SELECT count(*) FROM public.binance_bot_demo_dispatch_claim WHERE order_id='shd_66666666666666666666666666666666')<>1 THEN RAISE EXCEPTION 'CLAIM_NOT_DURABLE'; END IF;
END $$;
\echo 'PASS SQL 192/193 exact geometry, risk veto, account scope, role denial and durable one-shot authorization'
