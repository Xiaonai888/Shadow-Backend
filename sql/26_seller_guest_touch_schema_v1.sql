-- Batch 21. Internal guest touch storage, no payment or feature activation.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_seller_guest_sessions_v1 (
 session_digest text PRIMARY KEY CHECK (session_digest ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 claimed_by uuid,
 claimed_at timestamptz,
 CHECK (expires_at > created_at AND expires_at <= created_at + interval '720 hours'),
 CHECK ((claimed_by IS NULL) = (claimed_at IS NULL)),
 CHECK (claimed_at IS NULL OR (claimed_at >= created_at AND claimed_at < expires_at))
);
CREATE INDEX IF NOT EXISTS shadow_seller_guest_session_expiry_v1 ON public.shadow_seller_guest_sessions_v1(expires_at,session_digest);
CREATE TABLE IF NOT EXISTS public.shadow_seller_guest_touches_v1 (
 session_digest text NOT NULL REFERENCES public.shadow_seller_guest_sessions_v1(session_digest) ON DELETE CASCADE,
 story_id uuid NOT NULL,
 store_id uuid NOT NULL REFERENCES public.shadow_seller_stores_v1(id) ON DELETE RESTRICT,
 clicked_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 click_days integer NOT NULL CHECK (click_days BETWEEN 1 AND 90),
 interested_days integer NOT NULL CHECK (interested_days BETWEEN click_days AND 180),
 active_days integer NOT NULL CHECK (active_days BETWEEN 1 AND 365),
 reactivation_days integer NOT NULL CHECK (reactivation_days BETWEEN 1 AND 365),
 PRIMARY KEY(session_digest,story_id),
 CHECK (expires_at > clicked_at AND expires_at <= clicked_at + click_days*interval '24 hours')
);
ALTER TABLE public.shadow_seller_guest_sessions_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_guest_sessions_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_guest_touches_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_guest_touches_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_guest_sessions_v1,public.shadow_seller_guest_touches_v1 FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE public.shadow_seller_guest_sessions_v1 IS 'Internal HMAC digest only, not raw cookie. One verified buyer per session, absolute expiry. Never accept digest from HTTP body. No client or service_role access.';
COMMIT;
