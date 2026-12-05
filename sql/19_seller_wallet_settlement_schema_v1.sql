-- Internal shared-wallet settlement evidence, not a second wallet.
-- No existing table, grants, payment trigger or policy is changed.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_seller_wallet_credits_v1 (
 commission_id uuid PRIMARY KEY REFERENCES public.shadow_seller_commissions_v1(id) ON DELETE RESTRICT,
 seller_user_id uuid NOT NULL REFERENCES public.shadow_referral_wallets_v1(user_id) ON DELETE RESTRICT,
 ledger_source_key text NOT NULL UNIQUE,
 currency text NOT NULL CHECK(currency IN ('DIAMOND','USD')),
 usd_per_diamond numeric(24,12),
 rate_source text,
 credited_diamonds numeric(24,8) NOT NULL CHECK(credited_diamonds>0 AND credited_diamonds<'Infinity'::numeric),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(ledger_source_key='seller:commission:'||commission_id::text),
 CHECK((currency='DIAMOND' AND usd_per_diamond IS NULL AND rate_source IS NULL) OR
       (currency='USD' AND usd_per_diamond IS NOT NULL AND usd_per_diamond>0 AND usd_per_diamond<'Infinity'::numeric AND rate_source IS NOT NULL AND char_length(btrim(rate_source)) BETWEEN 1 AND 160))
);
CREATE INDEX IF NOT EXISTS shadow_seller_wallet_credits_user_page_v1 ON public.shadow_seller_wallet_credits_v1(seller_user_id,created_at DESC,commission_id);
CREATE TABLE IF NOT EXISTS public.shadow_seller_wallet_reversals_v1 (
 reversal_id uuid PRIMARY KEY REFERENCES public.shadow_seller_commission_reversals_v1(id) ON DELETE RESTRICT,
 commission_id uuid NOT NULL REFERENCES public.shadow_seller_wallet_credits_v1(commission_id) ON DELETE RESTRICT,
 ledger_source_key text NOT NULL UNIQUE,
 reversed_diamonds numeric(24,8) NOT NULL CHECK(reversed_diamonds>=0 AND reversed_diamonds<'Infinity'::numeric),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(ledger_source_key='seller:reversal:'||reversal_id::text)
);
CREATE INDEX IF NOT EXISTS shadow_seller_wallet_reversals_credit_v1 ON public.shadow_seller_wallet_reversals_v1(commission_id);
ALTER TABLE public.shadow_seller_wallet_credits_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_wallet_credits_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_wallet_reversals_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_wallet_reversals_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_wallet_credits_v1,public.shadow_seller_wallet_reversals_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.shadow_seller_wallet_credits_v1,public.shadow_seller_wallet_reversals_v1 TO service_role;
COMMENT ON TABLE public.shadow_seller_wallet_credits_v1 IS 'One credit evidence per seller commission; actual balance remains in existing referral wallet. USD conversion uses verified server rate snapshot. No direct API mutation.';
COMMIT;
