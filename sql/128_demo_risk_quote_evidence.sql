-- STAGING ONLY. Trusted backend must supply independently verified upper price bounds.
BEGIN;
CREATE TABLE public.binance_bot_demo_risk_quotes (
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 symbol text NOT NULL CHECK(symbol ~ '^[A-Z0-9]{2,16}USDT$'),
 upper_price numeric NOT NULL CHECK(upper_price > 0 AND upper_price < 1e16),
 observed_at timestamptz NOT NULL CHECK(isfinite(observed_at)),
 PRIMARY KEY(account_id,symbol)
);
ALTER TABLE public.binance_bot_demo_risk_quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_demo_risk_quotes FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.binance_bot_demo_risk_quotes TO service_role;
-- No writer granted until trusted quote ingestion is audited.
COMMIT;
