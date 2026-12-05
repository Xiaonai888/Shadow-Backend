-- Internal admin reader search. Execute only through an authorized server adapter.
-- Exact UUID or permanent code search; no username guessing or public lookup.
BEGIN;
CREATE INDEX IF NOT EXISTS shadow_referral_links_admin_page_v1
 ON public.shadow_referral_links_v1(linked_at DESC,reader_id);
CREATE INDEX IF NOT EXISTS shadow_referral_links_admin_expiry_v1
 ON public.shadow_referral_links_v1(expires_at,linked_at DESC,reader_id);
CREATE OR REPLACE FUNCTION public.shadow_referral_admin_readers_v1(
 p_page integer DEFAULT 1,p_search text DEFAULT '',p_status text DEFAULT 'all')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_offset bigint; v_search text; v_uid uuid; v_code_owner uuid; v_now timestamptz:=statement_timestamp(); v_result jsonb;
BEGIN
 v_offset:=public.shadow_referral_page_offset_v1(p_page);
 v_search:=upper(btrim(coalesce(p_search,'')));
 IF length(v_search)>100 OR p_status IS NULL OR p_status NOT IN ('all','active','expired') THEN
  RAISE EXCEPTION 'REFERRAL_ADMIN_FILTER_INVALID'; END IF;
 IF v_search<>'' THEN
  IF v_search ~ '^[A-F0-9]{8}(-[A-F0-9]{4}){3}-[A-F0-9]{12}$' THEN v_uid:=v_search::uuid;
  ELSIF v_search ~ '^[A-Z0-9]{8,32}$' THEN
   SELECT user_id INTO v_code_owner FROM public.shadow_referral_codes_v1 WHERE code=v_search;
  ELSE RAISE EXCEPTION 'REFERRAL_ADMIN_SEARCH_INVALID'; END IF;
 END IF;
 WITH candidates AS MATERIALIZED (
  SELECT l.reader_id,l.referrer_id,c.code AS referral_code,l.linked_at,l.expires_at,
   CASE WHEN l.expires_at<=v_now THEN 'expired' WHEN l.linked_at>v_now THEN 'scheduled' ELSE 'active' END AS status
  FROM public.shadow_referral_links_v1 l JOIN public.shadow_referral_codes_v1 c ON c.user_id=l.referrer_id
  WHERE (v_search='' OR l.reader_id=v_uid OR l.referrer_id=v_uid OR l.referrer_id=v_code_owner
    OR (v_code_owner IS NOT NULL AND l.reader_id=v_code_owner))
   AND (p_status='all' OR (p_status='expired' AND l.expires_at<=v_now)
     OR (p_status='active' AND l.linked_at<=v_now AND l.expires_at>v_now))
  ORDER BY l.linked_at DESC,l.reader_id LIMIT 11 OFFSET v_offset
 ), page_rows AS (
  SELECT c.*,EXISTS(SELECT 1 FROM public.shadow_referral_qualified_readers_v1 q WHERE q.reader_id=c.reader_id) AS qualified
  FROM candidates c ORDER BY c.linked_at DESC,c.reader_id LIMIT 10
 )
 SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.linked_at DESC,p.reader_id) FROM page_rows p),'[]'::jsonb),
   'page',p_page,'pageSize',10,'mayHaveNext',(SELECT count(*)>10 FROM candidates)) INTO v_result;
 RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_admin_readers_v1(integer,text,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
