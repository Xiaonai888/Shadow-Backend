-- Batch 22: narrow, read-only Supabase service-role bridge. No launch.
-- The Backend must verify the reader session before supplying p_user.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_read_server_v1(p_action text,p_user uuid,p_page integer DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p public.shadow_seller_policy_v1%ROWTYPE;
 s public.shadow_seller_stores_v1%ROWTYPE;
 result jsonb;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('overview','finance','history') OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 999999 OR (p_action<>'history' AND p_page<>1) THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 SELECT * INTO p FROM public.shadow_seller_policy_v1 WHERE id=1;
 IF NOT FOUND OR p.enabled IS DISTINCT FROM true THEN RAISE EXCEPTION 'SELLER_DISABLED'; END IF;
 IF p_user IS NULL OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=p_user AND u.is_active IS TRUE) THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 SELECT * INTO s FROM public.shadow_seller_stores_v1 WHERE owner_user_id=p_user;
 IF p_action='overview' THEN
  RETURN jsonb_build_object('store',CASE WHEN s.id IS NULL THEN NULL ELSE jsonb_build_object('id',s.id,'slug',s.slug,'name',s.display_name,'bio',s.bio,'avatarUrl',s.avatar_url,'status',s.status,'createdAt',s.created_at,'updatedAt',s.updated_at) END,
  'bookLimit',p.book_limit,'categoryLimit',p.category_limit,'bookCount',CASE WHEN s.status='active' THEN (SELECT count(*) FROM public.shadow_seller_books_v1 b WHERE b.store_id=s.id) ELSE NULL END);
 END IF;
 -- Preserve historical finance access for suspended/closed store owners.
 IF s.id IS NULL THEN RAISE EXCEPTION 'SELLER_FORBIDDEN'; END IF;
 IF p_action='finance' THEN
  SELECT jsonb_build_object('balance_diamonds',f.balance_diamonds::text,'reserved_diamonds',f.reserved_diamonds::text,'available_diamonds',f.available_diamonds::text,'seller_net_diamonds',f.seller_net_diamonds::text,'referral_net_diamonds',f.referral_net_diamonds::text,'episode_net_diamonds',f.episode_net_diamonds::text,'pdf_net_usd',f.pdf_net_usd::text) INTO STRICT result FROM public.shadow_seller_finance_overview_v1(p_user) f;
  RETURN result;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('commissionId',h.commission_id,'storyId',h.story_id,'saleKind',h.sale_kind,'currency',h.currency,'paidAmount',h.paid_amount::text,'commissionAmount',h.commission_amount::text,'creditedDiamonds',h.credited_diamonds::text,'reversedNative',h.reversed_native::text,'reversedDiamonds',h.reversed_diamonds::text,'purchasedAt',h.purchased_at) ORDER BY h.purchased_at DESC,h.commission_id DESC),'[]'::jsonb) INTO result FROM public.shadow_seller_finance_history_v1(p_user,p_page) h;
 RETURN jsonb_build_object('items',result,'page',p_page,'pageSize',10,'mayHaveNext',jsonb_array_length(result)=10);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_read_server_v1(text,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_read_server_v1(text,uuid,integer) TO service_role;
COMMIT;
