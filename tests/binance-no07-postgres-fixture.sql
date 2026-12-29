-- Test-only minimal prerequisite schema for REAL SQL 075/079/101/113/114/118/194-199.
-- Not a production migration. Never run on Supabase, staging or existing databases.
BEGIN;
DO $guard$
BEGIN
 IF current_database()<>'shadow_binance_no07_fixture'
    OR current_user<>'shadow_no07_fixture_owner'
    OR to_regclass('public.binance_bot_accounts') IS NOT NULL
    OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role'))
 THEN RAISE EXCEPTION 'PRIVATE_NO07_FIXTURE_ONLY'; END IF;
END $guard$;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE TABLE public.binance_bot_accounts (
 id uuid PRIMARY KEY, connected boolean NOT NULL DEFAULT true,
 credentials jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE public.binance_bot_active_account (
 singleton boolean PRIMARY KEY, account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id)
);
CREATE TABLE public.binance_bot_order_reservations (
 id text PRIMARY KEY CHECK(id ~ '^shd_[a-f0-9]{32}$'),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 symbol text NOT NULL,side text NOT NULL CHECK(side IN ('BUY','SELL')),
 quantity numeric(48,18) NOT NULL CHECK(quantity>0),
 state text NOT NULL CHECK(state IN ('RESERVED','UNKNOWN','RECONCILED'))
);
CREATE TABLE public.binance_bot_protective_drafts (
 reservation_id text PRIMARY KEY REFERENCES public.binance_bot_order_reservations(id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 symbol text NOT NULL,entry_price numeric(48,18) NOT NULL,
 stop_price numeric(48,18) NOT NULL,target_price numeric(48,18) NOT NULL
);
CREATE TABLE public.binance_bot_fill_summaries (
 reservation_id text PRIMARY KEY REFERENCES public.binance_bot_order_reservations(id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),summary jsonb NOT NULL
);
CREATE TABLE public.binance_bot_positions (
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 symbol text NOT NULL,base_asset text NOT NULL,quote_asset text NOT NULL,
 quantity numeric(48,18) NOT NULL,last_trade_id numeric(20,0),
 last_executed_at timestamptz, PRIMARY KEY(account_id,symbol)
);
CREATE TABLE public.binance_bot_position_events (
 reservation_id text NOT NULL REFERENCES public.binance_bot_order_reservations(id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),symbol text NOT NULL,
 side text NOT NULL,trade_id numeric(20,0) NOT NULL,executed_at timestamptz NOT NULL,
 quantity numeric(48,18) NOT NULL,quote_quantity numeric(48,18) NOT NULL,
 commission_asset text NOT NULL,commission numeric(48,18) NOT NULL,
 PRIMARY KEY(account_id,symbol,trade_id)
);
CREATE TABLE public.binance_bot_protective_exit_claims (
 entry_reservation_id text PRIMARY KEY REFERENCES public.binance_bot_protective_drafts(reservation_id),
 exit_reservation_id text NOT NULL UNIQUE REFERENCES public.binance_bot_order_reservations(id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 symbol text NOT NULL,quantity numeric(48,18) NOT NULL,
 trigger_kind text NOT NULL CHECK(trigger_kind IN ('STOP_LOSS','TAKE_PROFIT')),
 bound_last_trade_id numeric(20,0) NOT NULL,
 bound_last_executed_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
-- SQL 075 and SQL 101 need the original verifier signature. SQL 195/199
-- replace it *in place*, preserving the exact function OID/trigger dependency.
CREATE FUNCTION public.binance_bot_verify_position_order(uuid,text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=''
 AS $$ SELECT false $$;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;
COMMIT;
