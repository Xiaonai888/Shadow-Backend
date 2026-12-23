BEGIN;
CREATE TABLE IF NOT EXISTS public.binance_bot_accounts (
 id uuid PRIMARY KEY,
 name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
 connected boolean NOT NULL DEFAULT false,
 credentials text,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (NOT connected OR credentials IS NOT NULL)
);
ALTER TABLE public.binance_bot_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.binance_bot_accounts TO service_role;
COMMIT;
