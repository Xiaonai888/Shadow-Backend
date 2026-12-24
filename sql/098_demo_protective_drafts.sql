-- Staging migration only. No arming or execution. Requires 069 and 073.
BEGIN;
CREATE TABLE public.binance_bot_protective_drafts (
 reservation_id text PRIMARY KEY REFERENCES public.binance_bot_order_reservations(id),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 symbol text NOT NULL CHECK(symbol ~ '^[A-Z0-9]{2,16}USDT$'),
 entry_price numeric(48,18) NOT NULL CHECK(entry_price > 0),
 stop_price numeric(48,18) NOT NULL CHECK(stop_price > 0 AND stop_price < entry_price),
 target_price numeric(48,18) NOT NULL CHECK(target_price > entry_price),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.binance_bot_protective_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_protective_drafts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.binance_bot_protective_drafts TO service_role;
-- No INSERT/UPDATE grant or arming RPC: atomic reservation integration is required first.
COMMIT;
