BEGIN;
ALTER TABLE public.shadow_ai_content_settings ADD COLUMN IF NOT EXISTS ai_ratio integer NOT NULL DEFAULT 1 CHECK(ai_ratio BETWEEN 1 AND 9);
ALTER TABLE public.shadow_ai_content_settings ADD COLUMN IF NOT EXISTS schedule jsonb NOT NULL DEFAULT '{"mode":"DAILY","timezone":"Asia/Phnom_Penh","times":["07:00"]}'::jsonb CHECK(jsonb_typeof(schedule)='object' AND octet_length(schedule::text)<=4096);
GRANT SELECT, INSERT, UPDATE ON public.shadow_ai_content_settings TO service_role;
REVOKE ALL ON public.shadow_ai_content_settings FROM PUBLIC, anon, authenticated;
COMMIT;
