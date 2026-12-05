-- Reader bank details cannot use author_payment_methods (author_id is required).
-- Private, versioned QR metadata; shared uploader/verifier must supply a verified
-- object key (never a public URL). No storage bucket or payment provider is created.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_referral_reader_payment_profiles_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
 bank_name text NOT NULL CHECK(length(btrim(bank_name)) BETWEEN 1 AND 120),
 account_name text NOT NULL CHECK(length(btrim(account_name)) BETWEEN 2 AND 150),
 qr_object_key text NOT NULL UNIQUE CHECK(length(qr_object_key) BETWEEN 4 AND 500 AND qr_object_key !~ '(^/|://|[[:cntrl:]]|[?]|#|\.\.)'),
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 verified_by uuid NOT NULL,
 retired_at timestamptz,
 CHECK(retired_at IS NULL OR retired_at>=verified_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS shadow_referral_reader_profile_active_v1 ON public.shadow_referral_reader_payment_profiles_v1(user_id) WHERE retired_at IS NULL;
CREATE INDEX IF NOT EXISTS shadow_referral_reader_profile_history_v1 ON public.shadow_referral_reader_payment_profiles_v1(user_id,verified_at DESC,id DESC);
ALTER TABLE public.shadow_referral_reader_payment_profiles_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_referral_reader_payment_profiles_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_referral_reader_payment_profiles_v1 FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE public.shadow_referral_reader_payment_profiles_v1 IS 'Private immutable bank QR versions; only a trusted backend may verify ownership, durable private storage and bank details. Do not expose object keys via list APIs.';
COMMIT;
