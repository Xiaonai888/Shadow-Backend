-- STAGING ONLY. No execution permissions or existing function changes.
BEGIN;
CREATE TABLE public.binance_bot_demo_portfolio_limits (
 account_id uuid PRIMARY KEY REFERENCES public.binance_bot_accounts(id),
 max_portfolio_quote numeric(32,16) NOT NULL CHECK(max_portfolio_quote > 0 AND max_portfolio_quote < 1e16),
 max_order_quote numeric(32,16) NOT NULL CHECK(max_order_quote > 0 AND max_order_quote <= max_portfolio_quote)
);
ALTER TABLE public.binance_bot_demo_portfolio_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_demo_portfolio_limits FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.binance_bot_demo_portfolio_limits TO service_role;
COMMIT;
