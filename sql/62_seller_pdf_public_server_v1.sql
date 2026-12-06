-- Batch 47: optional PDF storefront snapshot. No payments, mapping writes or policy activation.
-- Keep this endpoint disabled until canonical PDF accounting, refunds and staging pass.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_public_pdf_server_v1(p_slug text,p_viewer uuid,p_story uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE snapshot jsonb; books jsonb;
BEGIN
 -- Preserve the existing storefront's eligibility, age, owner and page-size rules.
 snapshot:=public.shadow_seller_public_server_v1(p_slug,p_viewer,p_story);
 SELECT coalesce(jsonb_agg(x.book || jsonb_build_object('pdf',offer.pdf) ORDER BY x.ord),'[]'::jsonb)
 INTO books
 FROM jsonb_array_elements(snapshot->'items') WITH ORDINALITY AS x(book,ord)
 LEFT JOIN LATERAL (
  SELECT jsonb_build_object('productId',p.id,'authorPageUsername',ap.page_username,
    'priceUsd',to_char(q.paid,'FM9999999990.00')) AS pdf
  FROM public.author_store_products p
  JOIN public.author_pages ap ON ap.id=p.author_page_id AND ap.user_id=p.user_id AND ap.status='active'
  CROSS JOIN LATERAL (SELECT coalesce(nullif(p.sale_price::numeric,0),p.original_price::numeric) AS paid,p.original_price::numeric AS original) q
  WHERE p.id=public.shadow_seller_resolve_pdf_product_v1((x.book->>'storyId')::uuid,p_viewer)
    AND p.author_page_id=(x.book->>'authorId')::uuid
    AND p.status='active' AND p.product_type='pdf'
    AND ap.page_username ~ '^[a-z0-9_][a-z0-9_.-]{0,79}$'
    AND q.original>0 AND q.original<10000000000 AND q.paid>0 AND q.paid<=q.original
    AND q.paid*2>q.original AND q.paid=round(q.paid,2) AND q.original=round(q.original,2)
    AND coalesce(p.sale_price::numeric,0)>=0
 ) offer ON true;
 RETURN jsonb_set(snapshot,ARRAY['items'],books,false);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_public_pdf_server_v1(text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_public_pdf_server_v1(text,uuid,uuid) TO service_role;
COMMIT;
