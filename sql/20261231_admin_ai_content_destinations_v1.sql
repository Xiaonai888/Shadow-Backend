BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_ai_content_destinations (
 language text NOT NULL, category_id text NOT NULL,
 connection_id uuid REFERENCES public.social_media_connections(id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 2147483647),
 PRIMARY KEY(language,category_id),
 FOREIGN KEY(language,category_id) REFERENCES public.shadow_ai_content_settings(language,category_id) ON DELETE RESTRICT,
 UNIQUE(connection_id)
);
ALTER TABLE public.shadow_ai_content_destinations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shadow_ai_content_destinations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.shadow_ai_content_destinations TO service_role;
COMMIT;
