BEGIN;
CREATE TABLE public.binance_bot_research_policy (
 account_id uuid PRIMARY KEY REFERENCES public.binance_bot_accounts(id) ON DELETE CASCADE,
 policy jsonb NOT NULL CHECK (jsonb_typeof(policy)='object' AND octet_length(policy::text)<=65536),
 approved boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE public.binance_bot_research_policy ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_research_policy FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.binance_bot_research_policy TO service_role;
COMMIT;
