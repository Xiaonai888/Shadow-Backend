-- Backend MUST verify the existing admin session AND seller.stores.read
-- (initial mount owner-only). Never grant this RPC to browser roles.
-- Read access is independent of seller launch policy, for moderation/history.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_admin_read_server_v1(
 p_action text,p_store uuid,p_page integer,p_search text,p_status text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a jsonb; n integer;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('list','detail','actions')
 OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 999999
 OR p_search IS NULL OR char_length(p_search)>120 OR p_search<>btrim(p_search)
 OR (p_search<>'' AND char_length(p_search)<2)
 OR p_status IS NULL OR p_status NOT IN ('all','active','suspended','closed')
 OR (p_action='list' AND p_store IS NOT NULL)
 OR (p_action<>'list' AND (p_store IS NULL OR p_search<>'' OR p_status<>'all'))
 OR (p_action='detail' AND p_page<>1) THEN RAISE EXCEPTION 'SELLER_INVALID_INPUT'; END IF;
 IF p_action='list' THEN
  WITH candidates AS MATERIALIZED (
   SELECT s.id,s.created_at FROM public.shadow_seller_stores_v1 s
   WHERE (p_status='all' OR s.status=p_status)
   AND (p_search='' OR starts_with(lower(s.slug),lower(p_search)) OR starts_with(lower(s.display_name),lower(p_search)) OR s.id::text=lower(p_search) OR s.owner_user_id::text=lower(p_search))
   ORDER BY s.created_at DESC,s.id DESC LIMIT 11 OFFSET (p_page-1)*10
  ), page AS (SELECT * FROM candidates ORDER BY created_at DESC,id DESC LIMIT 10)
  SELECT (SELECT count(*)::integer FROM candidates),coalesce(jsonb_agg(public.shadow_seller_admin_store_snapshot_v1(q.id) ORDER BY q.created_at DESC,q.id DESC),'[]'::jsonb) INTO n,a FROM page q;
 ELSE
  a:=public.shadow_seller_admin_store_snapshot_v1(p_store);
  IF a IS NULL THEN RAISE EXCEPTION 'SELLER_STORE_NOT_AVAILABLE'; END IF;
  IF p_action='detail' THEN RETURN a; END IF;
  WITH candidates AS MATERIALIZED (
   SELECT x.id,x.actor_id,x.old_status,x.new_status,x.reason,x.created_at
   FROM public.shadow_seller_admin_actions_v1 x WHERE x.store_id=p_store
   ORDER BY x.created_at DESC,x.id DESC LIMIT 11 OFFSET (p_page-1)*10
  ), page AS (SELECT * FROM candidates ORDER BY created_at DESC,id DESC LIMIT 10)
  SELECT (SELECT count(*)::integer FROM candidates),coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.id DESC),'[]'::jsonb) INTO n,a FROM page q;
 END IF;
 RETURN jsonb_build_object('items',a,'page',p_page,'pageSize',10,'mayHaveNext',n>10);
END; $$;
REVOKE ALL ON FUNCTION public.shadow_seller_admin_read_server_v1(text,uuid,integer,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_seller_admin_read_server_v1(text,uuid,integer,text,text) TO service_role;
COMMIT;
