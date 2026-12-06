-- Batch 45: explicit, reviewed PDF-to-story mapping. No title matching.
-- No historical backfill, payment mutation, new trigger on existing tables, or launch.
-- One selected PDF per story and one story per selected PDF (current Seller UI).
-- SQL owner only. Do not expose these routines to browser or service_role.
BEGIN;
CREATE TABLE IF NOT EXISTS public.shadow_seller_pdf_story_links_v1 (
 story_id uuid PRIMARY KEY,
 product_id uuid NOT NULL UNIQUE,
 author_page_id uuid NOT NULL,
 author_user_id uuid NOT NULL,
 reviewed_by uuid NOT NULL,
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 enabled boolean NOT NULL DEFAULT true
);
-- No foreign key to existing business tables: do not interfere with deletion.
-- Every consumer must resolve against the current canonical source records.
ALTER TABLE public.shadow_seller_pdf_story_links_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shadow_seller_pdf_story_links_v1 FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shadow_seller_pdf_story_links_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.shadow_seller_link_pdf_story_v1(p_story uuid,p_product uuid,p_actor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_page uuid; v_author uuid; v_link public.shadow_seller_pdf_story_links_v1%ROWTYPE;
BEGIN
 IF p_story IS NULL OR p_product IS NULL OR p_actor IS NULL THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 PERFORM 1 FROM public.admin_users a WHERE a.id=p_actor AND lower(a.role::text)='owner' AND lower(coalesce(a.status::text,''))='active' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 SELECT s.author_id,s.user_id INTO v_page,v_author
 FROM public.stories s
 JOIN public.author_pages ap ON ap.id=s.author_id AND ap.user_id=s.user_id AND ap.status='active'
 JOIN public.users u ON u.id=s.user_id AND u.is_active IS TRUE
 JOIN public.author_store_products p ON p.id=p_product AND p.author_page_id=ap.id AND p.user_id=u.id
 WHERE s.id=p_story AND s.status='published' AND s.deleted_at IS NULL AND p.product_type='pdf' AND p.status='active'
 FOR SHARE OF s,ap,u,p;
 IF NOT FOUND THEN RAISE EXCEPTION 'SELLER_PDF_OWNER_OR_PRODUCT_MISMATCH'; END IF;
 INSERT INTO public.shadow_seller_pdf_story_links_v1(story_id,product_id,author_page_id,author_user_id,reviewed_by)
 VALUES(p_story,p_product,v_page,v_author,p_actor) ON CONFLICT DO NOTHING;
 SELECT * INTO v_link FROM public.shadow_seller_pdf_story_links_v1 WHERE story_id=p_story;
 IF NOT FOUND OR v_link.product_id IS DISTINCT FROM p_product OR v_link.author_page_id IS DISTINCT FROM v_page OR v_link.author_user_id IS DISTINCT FROM v_author OR v_link.enabled IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'SELLER_PDF_LINK_CONFLICT';
 END IF;
 RETURN v_link.product_id;
END; $$;
CREATE OR REPLACE FUNCTION public.shadow_seller_resolve_pdf_product_v1(p_story uuid,p_viewer uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT l.product_id FROM public.shadow_seller_pdf_story_links_v1 l
 JOIN public.stories s ON s.id=l.story_id AND s.author_id=l.author_page_id AND s.user_id=l.author_user_id
 JOIN public.author_pages ap ON ap.id=l.author_page_id AND ap.user_id=l.author_user_id AND ap.status='active'
 JOIN public.users u ON u.id=l.author_user_id AND u.is_active IS TRUE
 JOIN public.author_store_products p ON p.id=l.product_id AND p.author_page_id=l.author_page_id AND p.user_id=l.author_user_id
 WHERE l.story_id=p_story AND l.enabled AND p.product_type='pdf' AND p.status='active'
 AND public.shadow_seller_story_eligible_v1(p_story,p_viewer)
 -- Identity only, not payment eligibility. Checkout must verify actual price,
 -- funded order, discount, entitlement, author deduction and refund atomically.
$$;
REVOKE ALL ON FUNCTION public.shadow_seller_link_pdf_story_v1(uuid,uuid,uuid),public.shadow_seller_resolve_pdf_product_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE public.shadow_seller_pdf_story_links_v1 IS 'Explicit owner-reviewed story to PDF product relationship; never inferred by title. Internal only. Does not activate seller PDF checkout.';
COMMIT;
