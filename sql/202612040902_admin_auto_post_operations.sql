BEGIN;
-- Internal aggregate helper. Call only while holding the parent row lock.
CREATE FUNCTION public.shadow_aap_refresh_v1(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE s text;
BEGIN
 SELECT CASE
  WHEN count(*) FILTER (WHERE status='publishing')>0 THEN 'publishing'
  WHEN count(*) FILTER (WHERE status='scheduled')>0 THEN 'scheduled'
  WHEN count(*) FILTER (WHERE status='unknown')>0 THEN 'unknown'
  WHEN count(*) FILTER (WHERE status='published')=count(*) AND count(*)>0 THEN 'published'
  WHEN count(*) FILTER (WHERE status='published')>0 THEN 'partial'
  WHEN count(*) FILTER (WHERE status='failed')>0 THEN 'failed'
  WHEN count(*) FILTER (WHERE status='cancelled')>0 THEN 'cancelled'
  ELSE 'draft' END INTO s FROM public.shadow_admin_auto_post_targets WHERE post_id=p_id;
 UPDATE public.shadow_admin_auto_posts SET status=s,revision=revision+1,updated_at=now(),
 published_at=(SELECT max(t.published_at) FROM public.shadow_admin_auto_post_targets t WHERE t.post_id=p_id)
 WHERE id=p_id;
END $$;
CREATE FUNCTION public.shadow_aap_create_v1(p_actor uuid,p_request uuid,p_hash text,p_content text,p_language text,p_media jsonb,p_targets jsonb,p_mode text,p_scheduled timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.shadow_admin_auto_posts%ROWTYPE; x jsonb; s text; due timestamptz;
BEGIN
 IF p_actor IS NULL OR p_request IS NULL OR p_hash IS NULL THEN RAISE EXCEPTION 'AAP_INVALID'; END IF;
 -- Check replay before time validation (an unchanged retry may arrive after its schedule).
 SELECT * INTO r FROM public.shadow_admin_auto_posts WHERE actor_id=p_actor AND request_id=p_request;
 IF FOUND THEN
  IF r.request_hash<>p_hash THEN RAISE EXCEPTION 'AAP_REQUEST_CONFLICT'; END IF;
  RETURN jsonb_build_object('id',r.id,'revision',r.revision,'status',r.status,'replayed',true);
 END IF;
 IF p_content IS NULL OR length(p_content)>10000 OR p_language IS NULL OR p_language NOT IN ('km','en') OR p_mode IS NULL OR p_mode NOT IN ('draft','now','schedule') OR jsonb_typeof(p_media) IS DISTINCT FROM 'array' OR jsonb_typeof(p_targets) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'AAP_INVALID'; END IF;
 IF jsonb_array_length(p_media)>5 OR jsonb_array_length(p_targets)>100 OR (btrim(p_content)='' AND jsonb_array_length(p_media)=0) OR (p_mode<>'draft' AND jsonb_array_length(p_targets)=0) THEN RAISE EXCEPTION 'AAP_INVALID'; END IF;
 IF (p_mode='schedule' AND (p_scheduled IS NULL OR p_scheduled<=now())) OR (p_mode<>'schedule' AND p_scheduled IS NOT NULL) THEN RAISE EXCEPTION 'AAP_INVALID_TIME'; END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(p_media) LOOP
  IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR coalesce(x->>'key','')='' OR length(x->>'key')>1024 OR coalesce(x->>'url','') NOT LIKE 'https://%' OR length(x->>'url')>2048 THEN RAISE EXCEPTION 'AAP_INVALID_MEDIA'; END IF;
 END LOOP;
 s:=CASE WHEN p_mode='draft' THEN 'draft' ELSE 'scheduled' END;
 due:=CASE WHEN p_mode='now' THEN now() WHEN p_mode='schedule' THEN p_scheduled ELSE NULL END;
 INSERT INTO public.shadow_admin_auto_posts(actor_id,request_id,request_hash,content,language,media,status,scheduled_at)
 VALUES(p_actor,p_request,p_hash,p_content,p_language,p_media,s,due) ON CONFLICT(actor_id,request_id) DO NOTHING RETURNING * INTO r;
 IF NOT FOUND THEN
  SELECT * INTO STRICT r FROM public.shadow_admin_auto_posts WHERE actor_id=p_actor AND request_id=p_request;
  IF r.request_hash<>p_hash THEN RAISE EXCEPTION 'AAP_REQUEST_CONFLICT'; END IF;
  RETURN jsonb_build_object('id',r.id,'revision',r.revision,'status',r.status,'replayed',true);
 END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(p_targets) LOOP
  IF x->>'language' IS DISTINCT FROM p_language OR (p_mode<>'draft' AND x->>'ready' IS DISTINCT FROM 'true') THEN RAISE EXCEPTION 'AAP_DESTINATION_NOT_READY'; END IF;
  INSERT INTO public.shadow_admin_auto_post_targets(post_id,destination_id,platform,destination_type,name,status)
  VALUES(r.id,x->>'id',x->>'platform',x->>'type',x->>'name',s);
 END LOOP;
 INSERT INTO public.shadow_admin_auto_post_history(post_id,actor_id,action) VALUES(r.id,p_actor,'create');
 RETURN jsonb_build_object('id',r.id,'revision',r.revision,'status',r.status,'replayed',false);
END $$;
CREATE FUNCTION public.shadow_aap_action_v1(p_id uuid,p_actor uuid,p_revision integer,p_action text,p_scheduled timestamptz DEFAULT NULL,p_destinations text[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.shadow_admin_auto_posts%ROWTYPE; n integer;
BEGIN
 IF p_actor IS NULL OR p_revision IS NULL THEN RAISE EXCEPTION 'AAP_INVALID'; END IF;
 SELECT * INTO r FROM public.shadow_admin_auto_posts WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AAP_NOT_FOUND'; END IF;
 IF r.revision<>p_revision THEN RAISE EXCEPTION 'AAP_STALE'; END IF;
 IF p_action IN ('cancel','reschedule') THEN
  IF r.status<>'scheduled' OR EXISTS(SELECT 1 FROM public.shadow_admin_auto_post_targets WHERE post_id=p_id AND attempts>0) THEN RAISE EXCEPTION 'AAP_ACTION_CONFLICT'; END IF;
  IF p_action='reschedule' THEN
   IF p_scheduled IS NULL OR p_scheduled<=now() THEN RAISE EXCEPTION 'AAP_INVALID_TIME'; END IF;
   UPDATE public.shadow_admin_auto_posts SET scheduled_at=p_scheduled WHERE id=p_id;
  ELSE
   UPDATE public.shadow_admin_auto_post_targets SET status='cancelled' WHERE post_id=p_id AND status='scheduled';
  END IF;
 ELSIF p_action='retry' THEN
  IF r.status NOT IN ('failed','partial') OR coalesce(cardinality(p_destinations),0) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'AAP_ACTION_CONFLICT'; END IF;
  SELECT count(*) INTO n FROM public.shadow_admin_auto_post_targets WHERE post_id=p_id AND destination_id=ANY(p_destinations) AND status='failed' AND attempts<5;
  IF n<>cardinality(p_destinations) THEN RAISE EXCEPTION 'AAP_ACTION_CONFLICT'; END IF;
  UPDATE public.shadow_admin_auto_post_targets SET status='scheduled',error_code=NULL WHERE post_id=p_id AND destination_id=ANY(p_destinations);
  UPDATE public.shadow_admin_auto_posts SET scheduled_at=now() WHERE id=p_id;
 ELSE RAISE EXCEPTION 'AAP_INVALID'; END IF;
 INSERT INTO public.shadow_admin_auto_post_history(post_id,actor_id,action) VALUES(p_id,p_actor,p_action);
 PERFORM public.shadow_aap_refresh_v1(p_id);
 RETURN (SELECT jsonb_build_object('ok',true,'id',id,'revision',revision,'status',status) FROM public.shadow_admin_auto_posts WHERE id=p_id);
END $$;
CREATE FUNCTION public.shadow_aap_list_v1(p_language text,p_platform text,p_status text,p_query text,p_page integer,p_limit integer,p_day date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE result jsonb; q text;
BEGIN
 IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 30 OR length(coalesce(p_query,''))>100 OR p_language NOT IN ('all','km','en') OR p_platform NOT IN ('all','facebook','telegram') OR p_status NOT IN ('all','scheduled','published','draft','failed','cancelled') THEN RAISE EXCEPTION 'AAP_INVALID'; END IF;
 q:=replace(replace(replace(coalesce(p_query,''),chr(92),chr(92)||chr(92)),'%',chr(92)||'%'),'_',chr(92)||'_');
 WITH matched AS (
 SELECT p.id,p.revision,p.content,p.language,p.status,p.scheduled_at,p.published_at,p.created_at,p.media
 FROM public.shadow_admin_auto_posts p
 WHERE (p_language='all' OR p.language=p_language)
 AND (p_status='all' OR p.status=p_status OR (p_status='failed' AND p.status IN ('partial','unknown')))
 AND (p_platform='all' OR EXISTS(SELECT 1 FROM public.shadow_admin_auto_post_targets t WHERE t.post_id=p.id AND t.platform=p_platform))
 AND (q='' OR p.content ILIKE '%'||q||'%' OR EXISTS(SELECT 1 FROM public.shadow_admin_auto_post_targets t WHERE t.post_id=p.id AND t.name ILIKE '%'||q||'%'))
 AND (p_day IS NULL OR (p.scheduled_at >= (p_day::timestamp AT TIME ZONE 'Asia/Phnom_Penh') AND p.scheduled_at < ((p_day+1)::timestamp AT TIME ZONE 'Asia/Phnom_Penh')))
 ORDER BY coalesce(p.scheduled_at,p.published_at,p.created_at) DESC,p.id DESC OFFSET ((p_page-1)*p_limit) LIMIT (p_limit+1)
 ), page_rows AS (SELECT * FROM matched ORDER BY coalesce(scheduled_at,published_at,created_at) DESC,id DESC LIMIT p_limit)
 SELECT jsonb_build_object('hasMore',(SELECT count(*)>p_limit FROM matched),'items',coalesce(jsonb_agg(jsonb_build_object('id',p.id,'revision',p.revision,'content',p.content,'language',p.language,'status',p.status,'scheduledAt',p.scheduled_at,'publishedAt',p.published_at,'createdAt',p.created_at,'imageUrls',coalesce((SELECT jsonb_agg(m.value->>'url' ORDER BY m.ordinality) FROM jsonb_array_elements(p.media) WITH ORDINALITY m),'[]'::jsonb),'destinations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.destination_id,'name',t.name,'platform',t.platform,'type',t.destination_type,'status',t.status) ORDER BY t.destination_id) FROM public.shadow_admin_auto_post_targets t WHERE t.post_id=p.id),'[]'::jsonb)) ORDER BY coalesce(p.scheduled_at,p.published_at,p.created_at) DESC,p.id DESC),'[]'::jsonb)) INTO result FROM page_rows p;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.shadow_aap_refresh_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.shadow_aap_create_v1(uuid,uuid,text,text,text,jsonb,jsonb,text,timestamptz),public.shadow_aap_action_v1(uuid,uuid,integer,text,timestamptz,text[]),public.shadow_aap_list_v1(text,text,text,text,integer,integer,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aap_create_v1(uuid,uuid,text,text,text,jsonb,jsonb,text,timestamptz),public.shadow_aap_action_v1(uuid,uuid,integer,text,timestamptz,text[]),public.shadow_aap_list_v1(text,text,text,text,integer,integer,date) TO service_role;
COMMIT;
