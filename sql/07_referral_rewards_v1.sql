-- Reward foundation only. Proposed amounts deliberately NOT seeded or activated.
-- Reward qualification and grants to existing coin/voucher wallet come later.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_qualified_readers_v1 (
  reader_id uuid PRIMARY KEY REFERENCES public.shadow_referral_links_v1(reader_id) ON DELETE RESTRICT,
  qualified_at timestamptz NOT NULL DEFAULT now(),
  qualification_key text NOT NULL UNIQUE CHECK (length(qualification_key) BETWEEN 1 AND 250)
);
CREATE TABLE IF NOT EXISTS public.shadow_referral_reward_grants_v1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id uuid NOT NULL REFERENCES public.shadow_referral_codes_v1(user_id) ON DELETE RESTRICT,
  reader_id uuid REFERENCES public.shadow_referral_qualified_readers_v1(reader_id) ON DELETE RESTRICT,
  reward_kind text NOT NULL,
  reward_slot smallint NOT NULL,
  coins bigint NOT NULL CHECK (coins>=0),
  vouchers bigint NOT NULL CHECK (vouchers>=0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shadow_referral_reward_positive_v1 CHECK (coins>0 OR vouchers>0),
  CONSTRAINT shadow_referral_reward_slot_v1 CHECK (
    (reward_kind='reader' AND reward_slot BETWEEN 1 AND 10 AND reader_id IS NOT NULL) OR
    (reward_kind='milestone' AND reward_slot=10 AND reader_id IS NULL)
  ),
  CONSTRAINT shadow_referral_reward_once_v1 UNIQUE(referrer_id,reward_kind,reward_slot),
  CONSTRAINT shadow_referral_reward_reader_once_v1 UNIQUE(reader_id)
);
CREATE INDEX IF NOT EXISTS shadow_referral_reward_page_v1 ON public.shadow_referral_reward_grants_v1(referrer_id,created_at DESC,id DESC);
ALTER TABLE public.shadow_referral_qualified_readers_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_qualified_readers_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_reward_grants_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_reward_grants_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_referral_qualified_readers_v1,public.shadow_referral_reward_grants_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.shadow_referral_qualified_readers_v1,public.shadow_referral_reward_grants_v1 TO service_role;
COMMENT ON TABLE public.shadow_referral_reward_grants_v1 IS 'First ten qualified-reader slots and a single milestone slot. Future grant function must verify reader belongs to referrer, serialize slots and require ten qualified grants before milestone; credit existing coin/voucher system atomically.';
COMMIT;
