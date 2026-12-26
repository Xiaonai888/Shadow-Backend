BEGIN;
CREATE TABLE IF NOT EXISTS public.binance_bot_demo_recovery_draft_journal (
 id text PRIMARY KEY CHECK(id ~ '^shd_[0-9a-f]{32}$'),
 account_id uuid NOT NULL REFERENCES public.binance_bot_accounts(id),
 draft jsonb NOT NULL CHECK(jsonb_typeof(draft)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.binance_bot_demo_recovery_draft_journal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_demo_recovery_draft_journal FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
