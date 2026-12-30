-- Shadow AI Content Stage 2 / Batch 1. Run deliberately in Supabase SQL Editor.
-- Isolated library schema only: no scheduled jobs, API access, publishing or model calls.
-- Existing shadow_aap_* / social_promotion_* objects are intentionally untouched.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_ai_content_categories (
  id text PRIMARY KEY CHECK (id ~ '^[A-Z][A-Z0-9_]{1,39}$'),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 80),
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 100 CHECK (sort_order BETWEEN 0 AND 100000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.shadow_ai_content_categories(id,label,sort_order) VALUES
 ('LOVE_QUOTE','Love Quotes',0),('MINI_STORY','Mini Stories',1),
 ('MINI_COMIC','Mini Comics',2),('LIFE_QUESTION','Life Questions',3),
 ('LIFE_PSYCHOLOGY','Life & Psychology',4)
ON CONFLICT (id) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.shadow_ai_content_library (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  language text NOT NULL CHECK(language IN ('km','en','zh','ko','ja')),
  category_id text NOT NULL REFERENCES public.shadow_ai_content_categories(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK(source IN ('AI','MANUAL')),
  title text NOT NULL DEFAULT '' CHECK(char_length(title)<=200),
  caption text NOT NULL DEFAULT '' CHECK(char_length(caption)<=4000),
  body text NOT NULL DEFAULT '' CHECK(char_length(body)<=20000),
  image_key text NULL,
  status text NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','READY','SCHEDULED','PUBLISHING','PUBLISHED','FAILED','ARCHIVED')),
  revision integer NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483647),
  request_id uuid NULL UNIQUE,
  published_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(char_length(btrim(title)) + char_length(btrim(caption)) + char_length(btrim(body)) > 0),
  CHECK(image_key IS NULL OR (char_length(image_key)<=1024 AND image_key !~ '[[:cntrl:]]'))
);
CREATE INDEX IF NOT EXISTS shadow_ai_content_library_queue_idx
  ON public.shadow_ai_content_library(language,category_id,source,created_at,id)
  WHERE status='READY';
CREATE INDEX IF NOT EXISTS shadow_ai_content_library_list_idx
  ON public.shadow_ai_content_library(language,category_id,source,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS public.shadow_ai_content_settings (
  language text NOT NULL CHECK(language IN ('km','en','zh','ko','ja')),
  category_id text NOT NULL REFERENCES public.shadow_ai_content_categories(id) ON DELETE RESTRICT,
  auto_generate_enabled boolean NOT NULL DEFAULT false,
  auto_post_enabled boolean NOT NULL DEFAULT false,
  source_mode text NOT NULL DEFAULT 'MANUAL' CHECK(source_mode IN ('AI','MANUAL','MIX')),
  mix_strategy text NOT NULL DEFAULT 'ALTERNATE' CHECK(mix_strategy IN ('ALTERNATE','MANUAL_FIRST','AI_FIRST','RATIO')),
  allow_fallback boolean NOT NULL DEFAULT false,
  daily_limit integer NOT NULL DEFAULT 1 CHECK(daily_limit BETWEEN 1 AND 24),
  revision integer NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 2147483647),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(language,category_id)
);
ALTER TABLE public.shadow_ai_content_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_ai_content_library ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_ai_content_settings ENABLE ROW LEVEL SECURITY;
-- No user policies. Service role can later access through separately reviewed admin-only API.
REVOKE ALL ON public.shadow_ai_content_categories FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.shadow_ai_content_library FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.shadow_ai_content_settings FROM PUBLIC, anon, authenticated;
COMMIT;
