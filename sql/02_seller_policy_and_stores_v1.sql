-- Shadow Seller Store | Batch 01 | New isolated tables only.
-- Do not enable until finance, eligibility, API and regression tests pass.
-- Run AFTER 01 audit. No modification of existing referral/user/story tables.
BEGIN;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.users') AND attname='id' AND atttypid='uuid'::regtype AND attnum>0 AND NOT attisdropped)
 OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.stories') AND attname='id' AND atttypid='uuid'::regtype AND attnum>0 AND NOT attisdropped)
 THEN RAISE EXCEPTION 'SELLER_SOURCE_IDENTITY_AUDIT_REQUIRED'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.shadow_seller_policy_v1 (
 id smallint PRIMARY KEY CHECK (id=1),
 enabled boolean NOT NULL DEFAULT false,
 episode_commission_bps integer NOT NULL DEFAULT 1000 CHECK (episode_commission_bps=1000),
 pdf_commission_bps integer NOT NULL DEFAULT 1000 CHECK (pdf_commission_bps=1000),
 combined_commission_cap_bps integer NOT NULL DEFAULT 1000 CHECK (combined_commission_cap_bps=1000),
 referral_priority boolean NOT NULL DEFAULT true CHECK (referral_priority),
 book_limit integer NOT NULL DEFAULT 100 CHECK (book_limit=100),
 category_limit integer NOT NULL DEFAULT 10 CHECK (category_limit BETWEEN 1 AND 10),
 click_days integer NOT NULL DEFAULT 30 CHECK (click_days BETWEEN 1 AND 90),
 interested_days integer NOT NULL DEFAULT 90 CHECK (interested_days BETWEEN click_days AND 180),
 active_days integer NOT NULL DEFAULT 365 CHECK (active_days BETWEEN 1 AND 365),
 reactivation_days integer NOT NULL DEFAULT 180 CHECK (reactivation_days BETWEEN 1 AND 365),
 reactivation_inactivity_days integer NOT NULL DEFAULT 90 CHECK (reactivation_inactivity_days BETWEEN 1 AND 365),
 pending_limit integer NOT NULL DEFAULT 20 CHECK (pending_limit BETWEEN 1 AND 100),
 interested_limit integer NOT NULL DEFAULT 30 CHECK (interested_limit BETWEEN 1 AND 100),
 -- Unresolved business rules are fail-closed until approved and integrated.
 author_eligibility_mode text NOT NULL DEFAULT 'unconfirmed' CHECK (author_eligibility_mode IN ('unconfirmed','opt_in','automatic')),
 seller_discount_eligibility_mode text NOT NULL DEFAULT 'unconfirmed' CHECK (seller_discount_eligibility_mode IN ('unconfirmed','same_as_referral','all_positive_paid')),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (NOT enabled OR (author_eligibility_mode<>'unconfirmed' AND seller_discount_eligibility_mode<>'unconfirmed'))
);
INSERT INTO public.shadow_seller_policy_v1(id) VALUES (1) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.shadow_seller_stores_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_user_id uuid NOT NULL UNIQUE,
 slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{2,39}$' AND slug NOT IN ('new','create','admin','settings','search','manage','api','me','null','undefined')),
 display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 50),
 bio text NOT NULL DEFAULT '' CHECK (char_length(bio)<=250),
 avatar_url text CHECK (avatar_url IS NULL OR (char_length(avatar_url)<=2048 AND avatar_url ~ '^https://[^[:space:]]+$')),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,owner_user_id),
 CHECK (updated_at>=created_at)
);
CREATE INDEX IF NOT EXISTS shadow_seller_store_status_page_v1 ON public.shadow_seller_stores_v1(status,created_at DESC,id DESC);
ALTER TABLE public.shadow_seller_policy_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_policy_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_stores_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_stores_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_policy_v1,public.shadow_seller_stores_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.shadow_seller_policy_v1,public.shadow_seller_stores_v1 TO service_role;
COMMENT ON TABLE public.shadow_seller_policy_v1 IS 'Disabled foundation. Timings and secondary limits are provisional. Existing referral policy is unchanged. No settlement in batch 01.';
COMMENT ON TABLE public.shadow_seller_stores_v1 IS 'One store per canonical public.users UUID, including closed stores. No cover, followers, posts or public discovery. Trusted future adapter validates live user and Cloudflare media ownership. No FK to existing user table to avoid changing account deletion behavior.';
COMMIT;
