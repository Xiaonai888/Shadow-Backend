-- Additive only. Apply with the other Admin Auto Post migrations before mounting routes.
BEGIN;
CREATE TABLE public.shadow_admin_auto_posts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_id uuid NOT NULL,
 request_id uuid NOT NULL,
 request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
 content text NOT NULL CHECK (char_length(content)<=10000),
 language text NOT NULL CHECK (language IN ('km','en')),
 media jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(media)='array' AND jsonb_array_length(media)<=5),
 status text NOT NULL CHECK (status IN ('draft','scheduled','publishing','published','failed','partial','unknown','cancelled')),
 scheduled_at timestamptz,
 published_at timestamptz,
 revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(actor_id,request_id),
 CHECK (btrim(content)<>'' OR jsonb_array_length(media)>0),
 CHECK (status='draft' OR scheduled_at IS NOT NULL)
);
CREATE TABLE public.shadow_admin_auto_post_targets (
 post_id uuid NOT NULL REFERENCES public.shadow_admin_auto_posts(id) ON DELETE RESTRICT,
 destination_id text NOT NULL CHECK (length(destination_id) BETWEEN 1 AND 160),
 platform text NOT NULL CHECK (platform IN ('facebook','telegram')),
 destination_type text NOT NULL,
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 300),
 status text NOT NULL CHECK (status IN ('draft','scheduled','publishing','published','failed','unknown','cancelled')),
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
 claim_id uuid,
 claimed_at timestamptz,
 published_at timestamptz,
 remote_id text CHECK (length(remote_id)<=500),
 error_code text CHECK (error_code ~ '^[A-Z0-9_]{1,100}$'),
 PRIMARY KEY (post_id,destination_id),
 CHECK ((platform='facebook' AND destination_type='page') OR (platform='telegram' AND destination_type IN ('channel','group'))),
 CHECK ((status='publishing')=(claim_id IS NOT NULL AND claimed_at IS NOT NULL))
);
CREATE TABLE public.shadow_admin_auto_post_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 post_id uuid NOT NULL REFERENCES public.shadow_admin_auto_posts(id) ON DELETE RESTRICT,
 destination_id text,
 actor_id uuid,
 action text NOT NULL CHECK (action IN ('create','reschedule','cancel','retry','claim','published','failed','unknown')),
 error_code text CHECK (error_code ~ '^[A-Z0-9_]{1,100}$'),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shadow_aap_list_idx ON public.shadow_admin_auto_posts ((coalesce(scheduled_at,published_at,created_at)) DESC,id DESC);
CREATE INDEX shadow_aap_due_idx ON public.shadow_admin_auto_posts (scheduled_at,id) WHERE status IN ('scheduled','publishing');
CREATE INDEX shadow_aap_lang_idx ON public.shadow_admin_auto_posts (language,status,scheduled_at);
CREATE INDEX shadow_aap_target_filter_idx ON public.shadow_admin_auto_post_targets (platform,status,post_id);
CREATE INDEX shadow_aap_target_stale_idx ON public.shadow_admin_auto_post_targets (claimed_at,post_id) WHERE status='publishing';
CREATE INDEX shadow_aap_history_idx ON public.shadow_admin_auto_post_history (post_id,created_at DESC,id DESC);
ALTER TABLE public.shadow_admin_auto_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_admin_auto_post_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_admin_auto_post_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_admin_auto_posts,public.shadow_admin_auto_post_targets,public.shadow_admin_auto_post_history FROM PUBLIC,anon,authenticated,service_role;
-- All writes via service-role-only RPCs; direct read for bounded backend queries only.
GRANT SELECT ON public.shadow_admin_auto_posts,public.shadow_admin_auto_post_targets,public.shadow_admin_auto_post_history TO service_role;
COMMIT;
