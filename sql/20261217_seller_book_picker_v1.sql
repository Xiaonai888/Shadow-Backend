-- Reader Store picker. Run in Supabase SQL Editor after the existing Seller Store RPCs.
-- No changes to flags, payments, earnings, privileges on tables, or existing RPCs.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_pick_unlock_v1(p_story uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT EXISTS (
  SELECT 1 FROM public.episodes e
  WHERE e.story_id=p_story AND e.status='published' AND e.deleted_at IS NULL
   AND e.is_locked IS TRUE AND e.is_free_published IS NOT TRUE
   AND (e.first_published_at IS NULL OR e.first_published_at<=statement_timestamp())
   AND (e.scheduled_at IS NULL OR e.scheduled_at<=statement_timestamp())
 );
$$;
REVOKE ALL ON FUNCTION public.shadow_seller_pick_unlock_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- The optional PDF relation is only accessed when the server's PDF gates pass.
CREATE OR REPLACE FUNCTION public.shadow_seller_pick_pdf_v1(p_story uuid,p_user uuid,p_pdf boolean)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF p_pdf IS NOT TRUE THEN RETURN false; END IF;
 RETURN EXISTS(
  SELECT 1 FROM public.author_store_products pr
  JOIN public.author_pages a ON a.id=pr.author_page_id AND a.user_id=pr.user_id AND a.status='active'
  CROSS JOIN LATERAL (SELECT coalesce(nullif(pr.sale_price::numeric,0),pr.original_price::numeric) paid,
                              pr.original_price::numeric original) price
  WHERE pr.id=public.shadow_seller_resolve_pdf_product_v1(p_story,p_user)
    AND pr.status='active' AND pr.product_type='pdf'
    AND a.page_username ~ '^[a-z0-9_][a-z0-9_.-]{0,79}$'
    AND price.original>0 AND price.original<10000000000
    AND price.paid>0 AND price.paid<=price.original AND price.paid*2>price.original
    AND price.paid=round(price.paid,2) AND price.original=round(price.original,2)
    AND coalesce(pr.sale_price::numeric,0)>=0
 );
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_pick_pdf_v1(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- One common ranking for the last completed Mon-Sun in Cambodia, recomputed
-- on first use after week rollover or server restart. Never return this array to clients.
CREATE OR REPLACE FUNCTION public.shadow_seller_weekly_ids_v1()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH bounds AS (
  SELECT date_trunc('week',statement_timestamp() AT TIME ZONE 'Asia/Phnom_Penh')
         AT TIME ZONE 'Asia/Phnom_Penh' AS cutoff
 ), activity AS (
  SELECT t.story_id,count(*) AS n
  FROM public.episode_unlock_transactions t CROSS JOIN bounds w
  WHERE t.created_at>=w.cutoff-interval '168 hours' AND t.created_at<w.cutoff
   AND t.transaction_type='unlock' AND t.currency='diamond' AND t.amount>0
  GROUP BY t.story_id
 )
 SELECT ARRAY(
  SELECT ranked.id FROM (SELECT s.id FROM public.stories s LEFT JOIN activity a ON a.story_id=s.id
  WHERE s.status='published' AND s.deleted_at IS NULL AND s.is_adult IS NOT TRUE
  ORDER BY a.n DESC NULLS LAST,s.total_views DESC NULLS LAST,s.id OFFSET 0
  ) ranked
  WHERE public.shadow_seller_story_eligible_v1(ranked.id,NULL::uuid)
    AND public.shadow_seller_pick_unlock_v1(ranked.id)
  LIMIT 128
 );
$$;
REVOKE ALL ON FUNCTION public.shadow_seller_weekly_ids_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_weekly_ids_v1() TO service_role;

CREATE OR REPLACE FUNCTION public.shadow_seller_picker_v1(
 p_user uuid,p_store uuid,p_mode text,p_kind text,p_page integer,p_keyword text,
 p_story uuid,p_pdf boolean,p_pool uuid[]
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_count integer; v_size integer:=CASE WHEN p_mode='discover' THEN 6 ELSE 18 END;
 v_items jsonb; v_policy public.shadow_seller_policy_v1%ROWTYPE;
BEGIN
 IF p_mode IS NULL OR p_mode NOT IN ('discover','weekly','new','completed','search')
    OR p_kind IS NULL OR p_kind NOT IN ('all','novel','manga','chat_story','pdf')
    OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000 OR p_keyword IS NULL OR char_length(p_keyword)>120
    OR p_pool IS NULL OR cardinality(p_pool)>128
    OR (p_mode='search' AND (p_story IS NOT NULL)=(p_keyword<>''))
    OR (p_mode='discover' AND (p_page<>1 OR p_kind<>'all'))
 THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 SELECT p.* INTO v_policy FROM public.shadow_seller_policy_v1 p WHERE p.id=1;
 IF NOT FOUND OR v_policy.enabled IS NOT TRUE THEN RAISE EXCEPTION 'SELLER_DISABLED'; END IF;
 IF v_policy.author_eligibility_mode IS DISTINCT FROM 'automatic' THEN RAISE EXCEPTION 'SELLER_AUTHOR_POLICY_NOT_READY'; END IF;
 IF NOT EXISTS (
  SELECT 1 FROM public.shadow_seller_stores_v1 st
  JOIN public.users u ON u.id=st.owner_user_id AND u.is_active IS TRUE
  WHERE st.id=p_store AND st.owner_user_id=p_user AND st.status='active'
 ) THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 SELECT count(*) INTO v_count FROM public.shadow_seller_books_v1 WHERE store_id=p_store;
 IF v_count>=v_policy.book_limit OR (p_kind='pdf' AND p_pdf IS NOT TRUE) THEN
  RETURN jsonb_build_object('items','[]'::jsonb,'count',v_count,'hasNext',false);
 END IF;
 -- Rank/filter before serializing. A story can appear under its format and PDF
 -- but occupies exactly one store slot. No private story content is returned.
 WITH pool AS (
  SELECT id,pos FROM unnest(p_pool) WITH ORDINALITY AS x(id,pos)
 ), ordered AS (
  -- Sort only IDs with cheap predicates. The offset barrier keeps the live
  -- authorization and offer checks after ordering so LIMIT can stop early.
  SELECT s.id FROM public.stories s
  JOIN public.author_pages ap ON ap.id=s.author_id AND ap.user_id=s.user_id AND ap.status='active'
  LEFT JOIN pool r ON r.id=s.id
  WHERE s.status='published' AND s.deleted_at IS NULL AND btrim(s.title)<>''
   AND (s.is_shadow_exclusive IS NOT TRUE OR s.exclusive_status='approved')
   AND coalesce(nullif(btrim(ap.page_name),''),nullif(btrim(ap.page_username),'')) IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.shadow_seller_books_v1 b WHERE b.store_id=p_store AND b.story_id=s.id)
   AND (p_mode<>'discover' OR s.id=ANY(p_pool))
   AND (p_mode<>'completed' OR lower(s.story_status::text)='completed')
   AND (p_kind IN ('all','pdf') OR lower(replace(replace(coalesce(s.story_type::text,'novel'),' ','_'),'-','_'))=p_kind)
   AND (p_story IS NULL OR s.id=p_story)
   AND (p_keyword='' OR strpos(lower(s.title),lower(p_keyword))>0 OR strpos(lower(ap.page_name),lower(p_keyword))>0
     OR strpos(lower(ap.page_username),lower(p_keyword))>0)
  ORDER BY r.pos NULLS LAST,CASE WHEN p_mode='new' THEN s.created_at END DESC NULLS LAST,
    s.total_views DESC NULLS LAST,s.id OFFSET 0
 ), picked AS MATERIALIZED (
  SELECT o.id,row_number() OVER () AS seq FROM ordered o
  WHERE public.shadow_seller_story_eligible_v1(o.id,p_user)
   AND CASE WHEN p_kind='pdf' THEN public.shadow_seller_pick_pdf_v1(o.id,p_user,p_pdf)
            WHEN p_mode='discover' THEN public.shadow_seller_pick_unlock_v1(o.id)
            ELSE public.shadow_seller_pick_unlock_v1(o.id) OR public.shadow_seller_pick_pdf_v1(o.id,p_user,p_pdf) END
  LIMIT (v_size+1) OFFSET ((p_page-1)*v_size)
 ), results AS (
  SELECT s.id,s.title,s.cover_url,s.story_type,s.story_language,s.story_status,s.total_episodes,
   picked.seq, coalesce(nullif(btrim(ap.page_name),''),nullif(btrim(ap.page_username),'')) author_name
  FROM picked JOIN public.stories s ON s.id=picked.id JOIN public.author_pages ap ON ap.id=s.author_id
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('storyId',q.id,'title',q.title,'coverUrl',q.cover_url,
   'authorName',q.author_name,'storyType',q.story_type,'storyLanguage',q.story_language,
   'storyStatus',q.story_status,'totalEpisodes',q.total_episodes,
   'pdf',public.shadow_seller_pick_pdf_v1(q.id,p_user,p_pdf)) ORDER BY q.seq),'[]'::jsonb)
 INTO v_items FROM results q;
 RETURN jsonb_build_object('count',v_count,'hasNext',p_mode<>'discover' AND jsonb_array_length(v_items)>v_size,
  'items',CASE WHEN jsonb_array_length(v_items)>v_size THEN v_items-v_size ELSE v_items END);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_picker_v1(uuid,uuid,text,text,integer,text,uuid,boolean,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_picker_v1(uuid,uuid,text,text,integer,text,uuid,boolean,uuid[]) TO service_role;

-- Atomic insert-only selection. Never use the editor's upsert on existing books.
CREATE OR REPLACE FUNCTION public.shadow_seller_add_books_v1(p_user uuid,p_store uuid,p_ids uuid[],p_pdf boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n integer; sid uuid; policy public.shadow_seller_policy_v1%ROWTYPE;
BEGIN
 IF p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 100 OR array_ndims(p_ids)<>1 OR
   (SELECT count(DISTINCT id) FROM unnest(p_ids) ids(id))<>cardinality(p_ids)
 THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 policy:=public.shadow_seller_require_enabled_v1();
 PERFORM public.shadow_seller_lock_owned_store_v1(p_user,p_store);
 SELECT count(*) INTO n FROM public.shadow_seller_books_v1 WHERE store_id=p_store;
 IF n+cardinality(p_ids)>policy.book_limit THEN RAISE EXCEPTION 'SELLER_BOOK_LIMIT'; END IF;
 IF EXISTS(SELECT 1 FROM public.shadow_seller_books_v1 WHERE store_id=p_store AND story_id=ANY(p_ids))
 THEN RAISE EXCEPTION 'SELLER_STORY_INELIGIBLE'; END IF;
 FOREACH sid IN ARRAY p_ids LOOP
  IF NOT EXISTS(SELECT 1 FROM public.stories s WHERE s.id=sid AND (s.is_shadow_exclusive IS NOT TRUE OR s.exclusive_status='approved'))
    OR NOT (public.shadow_seller_pick_unlock_v1(sid) OR public.shadow_seller_pick_pdf_v1(sid,p_user,p_pdf))
  THEN RAISE EXCEPTION 'SELLER_STORY_INELIGIBLE'; END IF;
  PERFORM public.shadow_seller_story_catalog_server_v1('save_book',p_user,p_store,
   jsonb_build_object('storyId',sid,'description','','storyLength','unspecified','displayOrder',0,'categoryIds','[]'::jsonb));
 END LOOP;
 RETURN jsonb_build_object('added',cardinality(p_ids),'count',n+cardinality(p_ids));
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_add_books_v1(uuid,uuid,uuid[],boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_add_books_v1(uuid,uuid,uuid[],boolean) TO service_role;
COMMIT;
