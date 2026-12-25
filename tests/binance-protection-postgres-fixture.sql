-- TEST FIXTURE ONLY. Run through binance-protection-postgres-check.sh.
-- Never run in Supabase SQL Editor or an existing database.
BEGIN;
DO $guard$
BEGIN
 IF current_database() <> 'shadow_protection_fixture'
    OR current_user <> 'shadow_protection_fixture_owner'
    OR to_regclass('public.binance_bot_accounts') IS NOT NULL
    OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','shadow_protection_untrusted'))
 THEN RAISE EXCEPTION 'Requires fresh private protection fixture database'; END IF;
END $guard$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE ROLE shadow_protection_untrusted NOLOGIN;
CREATE SCHEMA shadow_protection_fixture_guard;
CREATE TABLE shadow_protection_fixture_guard.marker (id boolean PRIMARY KEY CHECK(id));
INSERT INTO shadow_protection_fixture_guard.marker VALUES (true);

-- Minimal synthetic relations matching the columns/types read by SQL 124/127.
-- Not a copy or replacement of the production schema or existing migrations.
CREATE TABLE public.binance_bot_accounts (
 id uuid PRIMARY KEY, connected boolean NOT NULL, credentials jsonb
);
CREATE TABLE public.binance_bot_active_account (
 singleton boolean PRIMARY KEY CHECK(singleton), account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id)
);
CREATE TABLE public.binance_bot_demo_control (
 account_id uuid PRIMARY KEY REFERENCES public.binance_bot_accounts(id), enabled boolean NOT NULL
);
CREATE TABLE public.binance_bot_order_reservations (
 id text PRIMARY KEY, account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 symbol text NOT NULL, side text NOT NULL CHECK(side IN ('BUY','SELL')),
 state text NOT NULL CHECK(state IN ('RESERVED','UNKNOWN','RECONCILED'))
);
CREATE TABLE public.binance_bot_protective_drafts (
 reservation_id text PRIMARY KEY REFERENCES public.binance_bot_order_reservations(id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id), symbol text NOT NULL,
 entry_price numeric(48,18) NOT NULL, stop_price numeric(48,18) NOT NULL, target_price numeric(48,18) NOT NULL
);
CREATE TABLE public.binance_bot_protective_state (
 reservation_id text PRIMARY KEY REFERENCES public.binance_bot_protective_drafts(reservation_id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id), symbol text NOT NULL,
 quantity numeric(48,18) NOT NULL, last_trade_id numeric(20,0) NOT NULL, last_executed_at timestamptz NOT NULL,
 armed_trade_id numeric(20,0), armed_executed_at timestamptz
);
CREATE TABLE public.binance_bot_positions (
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id), symbol text NOT NULL,
 base_asset text NOT NULL, quote_asset text NOT NULL, quantity numeric(48,18) NOT NULL,
 last_trade_id numeric(20,0) NOT NULL,last_executed_at timestamptz NOT NULL,
 PRIMARY KEY(account_id,symbol)
);
CREATE TABLE public.binance_bot_protective_exit_claims (
 entry_reservation_id text PRIMARY KEY REFERENCES public.binance_bot_protective_drafts(reservation_id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),symbol text NOT NULL,
 exit_reservation_id text NOT NULL UNIQUE REFERENCES public.binance_bot_order_reservations(id)
);
CREATE TABLE public.binance_bot_protective_exit_history (
 exit_reservation_id text PRIMARY KEY REFERENCES public.binance_bot_order_reservations(id),
 entry_reservation_id text NOT NULL REFERENCES public.binance_bot_protective_drafts(reservation_id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id), remaining_quantity numeric(48,18) NOT NULL
);
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;

INSERT INTO public.binance_bot_accounts VALUES
 ('11111111-1111-4111-8111-111111111111',true,'{"fixture":true}'),
 ('22222222-2222-4222-8222-222222222222',true,'{"fixture":true}');
INSERT INTO public.binance_bot_active_account VALUES (true,'11111111-1111-4111-8111-111111111111');
INSERT INTO public.binance_bot_demo_control VALUES
 ('11111111-1111-4111-8111-111111111111',true), ('22222222-2222-4222-8222-222222222222',true);
INSERT INTO public.binance_bot_order_reservations VALUES
 ('shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','BTCUSDT','BUY','RECONCILED');
INSERT INTO public.binance_bot_protective_drafts VALUES
 ('shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','BTCUSDT',100,90,120);
INSERT INTO public.binance_bot_positions VALUES
 ('11111111-1111-4111-8111-111111111111','BTCUSDT','BTC','USDT',1,12,now()-interval '1 hour');
INSERT INTO public.binance_bot_protective_state VALUES
 ('shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','BTCUSDT',1,12,
 now()-interval '1 hour',12,now()-interval '1 hour');
COMMIT;
