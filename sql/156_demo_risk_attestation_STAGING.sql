-- Isolated staging only. No runtime grants or changes to existing evidence RPCs.
BEGIN;
CREATE TABLE IF NOT EXISTS public.binance_bot_demo_inventory_attestations (
 account_id uuid PRIMARY KEY REFERENCES public.binance_bot_accounts(id),
 observed_at timestamptz NOT NULL CHECK(isfinite(observed_at)),
 inventory jsonb NOT NULL CHECK(jsonb_typeof(inventory)='array' AND jsonb_array_length(inventory)<=20)
);
ALTER TABLE public.binance_bot_demo_inventory_attestations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binance_bot_demo_inventory_attestations FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
