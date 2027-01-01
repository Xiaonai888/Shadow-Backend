-- Shadow AI Content: persistent master automation switch. OFF by default.
-- Apply with the Stage 2/3 migrations. No worker is enabled by this migration.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_ai_content_master (
 id smallint PRIMARY KEY DEFAULT 1 CHECK (id=1),
 automation_enabled boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>=1),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.shadow_ai_content_master ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_ai_content_master FROM PUBLIC,anon,authenticated;
GRANT SELECT,UPDATE ON TABLE public.shadow_ai_content_master TO service_role;
-- Only one row. An existing disabled row is not silently enabled/reset.
INSERT INTO public.shadow_ai_content_master(id,automation_enabled,revision)
 VALUES (1,false,1) ON CONFLICT(id) DO NOTHING;
COMMIT;
