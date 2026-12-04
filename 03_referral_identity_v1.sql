-- Install only after audit confirms the canonical reader/user ID is UUID.
-- No existing user table is modified. Final identity FK/authorization adapter
-- must be added after the live canonical identity is confirmed.
-- No client writes, no public lookup, no triggers on existing income tables.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_codes_v1 (
  user_id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{8,32}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.shadow_referral_links_v1 (
  reader_id uuid PRIMARY KEY,
  referrer_id uuid NOT NULL REFERENCES public.shadow_referral_codes_v1(user_id) ON DELETE RESTRICT,
  linked_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT shadow_referral_not_self_v1 CHECK (reader_id <> referrer_id),
  CONSTRAINT shadow_referral_one_year_v1 CHECK (
    expires_at = (((linked_at AT TIME ZONE 'UTC') + interval '1 year') AT TIME ZONE 'UTC')
  )
);
CREATE INDEX IF NOT EXISTS shadow_referral_links_referrer_page_v1
  ON public.shadow_referral_links_v1(referrer_id, linked_at DESC, reader_id);
CREATE INDEX IF NOT EXISTS shadow_referral_links_referrer_expiry_v1
  ON public.shadow_referral_links_v1(referrer_id, expires_at);
-- Expiry is derived on each use: active iff linked_at <= now < expires_at.
-- Do not delete expired rows: the reader_id primary key is the lifetime lock.
ALTER TABLE public.shadow_referral_codes_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_codes_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_links_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_links_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_referral_codes_v1, public.shadow_referral_links_v1 FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.shadow_referral_codes_v1, public.shadow_referral_links_v1 TO service_role;
COMMENT ON TABLE public.shadow_referral_links_v1 IS 'One lifetime referral binding per reader. Commission eligibility ends at expires_at (UTC calendar year). Preserve historical binding. Writes require a later trusted integration.';
COMMENT ON TABLE public.shadow_referral_codes_v1 IS 'One permanent code per canonical user. No client or service-role direct mutation in foundation.';
COMMIT;
