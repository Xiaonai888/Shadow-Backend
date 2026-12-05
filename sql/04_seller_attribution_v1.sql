-- Attribution schema only. NO wallet, payment triggers, credits or deductions.
-- First valid buyer/story lock; expiry and transitions enforced by future trusted RPC.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_seller_attributions_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 buyer_user_id uuid NOT NULL,
 story_id uuid NOT NULL,
 store_id uuid NOT NULL,
 seller_user_id uuid NOT NULL,
 cycle_kind text NOT NULL DEFAULT 'new_story' CHECK (cycle_kind IN ('new_story','reactivation','direct_purchase')),
 state text NOT NULL DEFAULT 'clicked' CHECK (state IN ('clicked','interested','active','expired','cancelled')),
 clicked_at timestamptz NOT NULL,
 interested_at timestamptz,
 activated_at timestamptz,
 expires_at timestamptz NOT NULL,
 closed_at timestamptz,
 -- Snapshot provisional policy when creating an attribution; no retroactive extension.
 click_days integer NOT NULL DEFAULT 30 CHECK (click_days BETWEEN 1 AND 90),
 interested_days integer NOT NULL DEFAULT 90 CHECK (interested_days BETWEEN click_days AND 180),
 active_days integer NOT NULL DEFAULT 365 CHECK (active_days BETWEEN 1 AND 365),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(store_id,seller_user_id) REFERENCES public.shadow_seller_stores_v1(id,owner_user_id) ON DELETE RESTRICT,
 CHECK (buyer_user_id<>seller_user_id),
 CHECK (expires_at>clicked_at),
 CHECK (interested_at IS NULL OR interested_at>=clicked_at),
 CHECK (activated_at IS NULL OR (activated_at>=clicked_at AND (interested_at IS NULL OR activated_at>=interested_at))),
 CHECK (closed_at IS NULL OR closed_at>=clicked_at),
 CHECK (updated_at>=created_at),
 CHECK ((state='clicked' AND interested_at IS NULL AND activated_at IS NULL AND closed_at IS NULL)
     OR (state='interested' AND interested_at IS NOT NULL AND activated_at IS NULL AND closed_at IS NULL)
     OR (state='active' AND activated_at IS NOT NULL AND closed_at IS NULL)
     OR (state IN ('expired','cancelled') AND closed_at IS NOT NULL)),
 CHECK (state<>'clicked' OR expires_at=clicked_at+click_days*interval '24 hours'),
 CHECK (state<>'interested' OR (interested_at<clicked_at+click_days*interval '24 hours' AND expires_at=clicked_at+interested_days*interval '24 hours')),
 CHECK (activated_at IS NULL OR activated_at<clicked_at+(CASE WHEN interested_at IS NULL THEN click_days ELSE interested_days END)*interval '24 hours'),
 CHECK (state<>'active' OR expires_at=activated_at+active_days*interval '24 hours'),
 CHECK (state<>'expired' OR closed_at>=expires_at)
);
-- At most one OPEN attribution per buyer/story. Trusted transition must close
-- expired entries under lock before considering a new candidate.
CREATE UNIQUE INDEX IF NOT EXISTS shadow_seller_attribution_open_pair_v1 ON public.shadow_seller_attributions_v1(buyer_user_id,story_id) WHERE state IN ('clicked','interested','active');
-- At most one activated first-purchase cycle, and one activated reactivation.
-- Expired unconverted clicks do not consume these rights.
CREATE UNIQUE INDEX IF NOT EXISTS shadow_seller_attribution_new_once_v1 ON public.shadow_seller_attributions_v1(buyer_user_id,story_id) WHERE cycle_kind='new_story' AND activated_at IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS shadow_seller_attribution_reactivation_once_v1 ON public.shadow_seller_attributions_v1(buyer_user_id,story_id) WHERE cycle_kind='reactivation' AND activated_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS shadow_seller_attribution_buyer_state_v1 ON public.shadow_seller_attributions_v1(buyer_user_id,state,expires_at);
CREATE INDEX IF NOT EXISTS shadow_seller_attribution_expiry_v1 ON public.shadow_seller_attributions_v1(expires_at,id) WHERE state IN ('clicked','interested','active');
CREATE INDEX IF NOT EXISTS shadow_seller_attribution_seller_page_v1 ON public.shadow_seller_attributions_v1(seller_user_id,created_at DESC,id DESC);
ALTER TABLE public.shadow_seller_attributions_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_attributions_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_attributions_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.shadow_seller_attributions_v1 TO service_role;
COMMENT ON TABLE public.shadow_seller_attributions_v1 IS 'Disabled schema only. Canonical seller ownership, listing eligibility, timestamp validity, guest claim, pending/interest caps, direct-purchase scope, reactivation eligibility, state transitions and settlement MUST be verified in future transactional functions. Never infer eligibility solely from this table. No cascade from store listing removal. Never use client-supplied prices or seller IDs as authority.';
COMMIT;
