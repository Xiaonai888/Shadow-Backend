-- Isolated store catalog. Original stories/PDFs are NEVER copied.
-- Slot constraints make the hard caps race-safe even with concurrent inserts.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_seller_books_v1 (
 store_id uuid NOT NULL REFERENCES public.shadow_seller_stores_v1(id) ON DELETE RESTRICT,
 story_id uuid NOT NULL,
 slot_no smallint NOT NULL CHECK (slot_no BETWEEN 1 AND 100),
 promotion_description text NOT NULL DEFAULT '' CHECK (char_length(promotion_description)<=2000),
 story_length text NOT NULL DEFAULT 'unspecified' CHECK (story_length IN ('unspecified','short','long')),
 display_order integer NOT NULL DEFAULT 0 CHECK (display_order BETWEEN 0 AND 1000000),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(store_id,story_id),
 UNIQUE(store_id,slot_no),
 CHECK (updated_at>=created_at)
);
CREATE INDEX IF NOT EXISTS shadow_seller_books_page_v1 ON public.shadow_seller_books_v1(store_id,display_order,story_id);
CREATE INDEX IF NOT EXISTS shadow_seller_books_story_v1 ON public.shadow_seller_books_v1(story_id,store_id);
CREATE TABLE IF NOT EXISTS public.shadow_seller_categories_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 store_id uuid NOT NULL REFERENCES public.shadow_seller_stores_v1(id) ON DELETE RESTRICT,
 slot_no smallint NOT NULL CHECK (slot_no BETWEEN 1 AND 10),
 name text NOT NULL CHECK (name=btrim(name) AND char_length(name) BETWEEN 1 AND 30 AND lower(name) NOT IN ('all','pdf')),
 display_order integer NOT NULL DEFAULT 0 CHECK (display_order BETWEEN 0 AND 1000000),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(store_id,id), UNIQUE(store_id,slot_no)
);
CREATE UNIQUE INDEX IF NOT EXISTS shadow_seller_categories_name_v1 ON public.shadow_seller_categories_v1(store_id,lower(name));
CREATE INDEX IF NOT EXISTS shadow_seller_categories_page_v1 ON public.shadow_seller_categories_v1(store_id,display_order,id);
CREATE TABLE IF NOT EXISTS public.shadow_seller_category_books_v1 (
 store_id uuid NOT NULL,
 category_id uuid NOT NULL,
 story_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(store_id,category_id,story_id),
 FOREIGN KEY(store_id,category_id) REFERENCES public.shadow_seller_categories_v1(store_id,id) ON DELETE CASCADE,
 FOREIGN KEY(store_id,story_id) REFERENCES public.shadow_seller_books_v1(store_id,story_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS shadow_seller_category_books_story_v1 ON public.shadow_seller_category_books_v1(store_id,story_id,category_id);
ALTER TABLE public.shadow_seller_books_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_books_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_categories_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_categories_v1 FORCE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_category_books_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_category_books_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_books_v1,public.shadow_seller_categories_v1,public.shadow_seller_category_books_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON TABLE public.shadow_seller_books_v1,public.shadow_seller_categories_v1,public.shadow_seller_category_books_v1 TO service_role;
COMMENT ON TABLE public.shadow_seller_books_v1 IS 'Exactly one listing per store/story; maximum 100 via slots. No external FK: future trusted adapter validates current story eligibility and hides deleted/unpublished stories. Removing a listing must not remove earned commission or attribution history.';
COMMENT ON TABLE public.shadow_seller_categories_v1 IS 'Custom tabs only; All/PDF derived from catalog and original story data. Slot hard ceiling 10; future adapter enforces configured lower cap.';
COMMIT;
