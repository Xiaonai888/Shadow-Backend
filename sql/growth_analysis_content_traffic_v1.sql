BEGIN;
CREATE OR REPLACE FUNCTION public.get_shadow_growth_content_traffic_v1(p_day date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
 today date := (now() AT TIME ZONE 'Asia/Phnom_Penh')::date;
 lo timestamptz; hi timestamptz; ep_count bigint; authors bigint; sessions bigint; sources jsonb;
BEGIN
 IF p_day IS NULL OR p_day >= today OR p_day < today-90 THEN RAISE EXCEPTION 'GROWTH_DATE_OUT_OF_RANGE' USING ERRCODE='22023'; END IF;
 lo := p_day::timestamp AT TIME ZONE 'Asia/Phnom_Penh'; hi := (p_day+1)::timestamp AT TIME ZONE 'Asia/Phnom_Penh';
 WITH bounded AS MATERIALIZED (
 SELECT e.story_id FROM public.episodes e WHERE e.first_published_at >= lo AND e.first_published_at < hi LIMIT 10001
 ) SELECT count(*), count(DISTINCT s.author_id) INTO ep_count, authors FROM bounded b LEFT JOIN public.stories s ON s.id=b.story_id;
 WITH bounded AS MATERIALIZED (
 SELECT CASE WHEN coalesce(referrer,'')='' THEN 'no_referrer'
 WHEN referrer ~* '^https?://([a-z0-9-]+\.)*(facebook\.com|fb\.com|instagram\.com|tiktok\.com|t\.me)/' THEN 'social'
 WHEN referrer ~* '^https?://([a-z0-9-]+\.)*(google\.com|bing\.com|search\.yahoo\.com)/' THEN 'search'
 ELSE 'other' END AS source
 FROM public.anonymous_visitor_sessions WHERE first_seen_at >= lo AND first_seen_at < hi AND is_suspected_bot IS FALSE LIMIT 10001
 ), grouped AS (SELECT source,count(*) AS n FROM bounded GROUP BY source)
 SELECT coalesce(sum(n),0),coalesce(jsonb_object_agg(source,n),'{}'::jsonb) INTO sessions,sources FROM grouped;
 RETURN jsonb_build_object('date',p_day,'new_episodes',CASE WHEN ep_count<=10000 THEN ep_count END,'publishing_authors',CASE WHEN ep_count<=10000 THEN authors END,'visitor_sessions',CASE WHEN sessions<=10000 THEN sessions END,'traffic_sources',CASE WHEN sessions<=10000 THEN sources END,'content_status',CASE WHEN ep_count<=10000 THEN 'observed' ELSE 'partial' END,'traffic_status',CASE WHEN sessions<=10000 THEN 'observed' ELSE 'partial' END);
END; $$;
REVOKE ALL ON FUNCTION public.get_shadow_growth_content_traffic_v1(date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_shadow_growth_content_traffic_v1(date) TO service_role;
COMMIT;
