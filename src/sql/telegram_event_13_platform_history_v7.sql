BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS public.telegram_event_telegram_opt_out (
  event_id uuid NOT NULL,
  language text NOT NULL,
  PRIMARY KEY(event_id,language),
  FOREIGN KEY(event_id,language) REFERENCES public.telegram_event_contents(event_id,language) ON DELETE CASCADE
);
ALTER TABLE public.telegram_event_telegram_opt_out ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_event_telegram_opt_out FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,DELETE ON public.telegram_event_telegram_opt_out TO service_role;
CREATE OR REPLACE FUNCTION public.telegram_event_telegram_enabled_v7(p_event uuid,p_language text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
SELECT NOT EXISTS(SELECT 1 FROM public.telegram_event_telegram_opt_out WHERE event_id=p_event AND language=p_language);
$$;
CREATE OR REPLACE FUNCTION public.telegram_event_admin_save_v7(p_id uuid, p_revision bigint, p_event jsonb, p_contents jsonb)
RETURNS uuid LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  old_row public.telegram_events%ROWTYPE;
  event_id_value uuid;
  event_status text := p_event->>'status';
  mode_value text := p_event->>'schedule_mode';
  slots_value jsonb := p_event->'schedule_slots';
  start_value date := (p_event->>'starts_on')::date;
  end_value date := (p_event->>'ends_on')::date;
  next_value timestamptz;
  item jsonb;
  changed_schedule boolean := true;
  selected jsonb;
BEGIN
  IF jsonb_typeof(p_event) IS DISTINCT FROM 'object' OR jsonb_typeof(p_contents) IS DISTINCT FROM 'array' OR jsonb_array_length(p_contents) > 5 THEN
    RAISE EXCEPTION 'EVENT_INVALID_INPUT';
  END IF;
  IF event_status IS NULL OR event_status NOT IN ('draft','active','paused','archived') THEN RAISE EXCEPTION 'EVENT_INVALID_STATUS'; END IF;
  IF p_id IS NULL THEN
    IF p_revision IS NOT NULL OR event_status = 'archived' OR jsonb_array_length(p_contents) = 0 THEN RAISE EXCEPTION 'EVENT_INVALID_INPUT'; END IF;
  ELSE
    SELECT * INTO old_row FROM public.telegram_events WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_NOT_FOUND'; END IF;
    IF p_revision IS DISTINCT FROM old_row.revision OR old_row.status = 'archived' THEN RAISE EXCEPTION 'EVENT_CONFLICT'; END IF;
    changed_schedule := (old_row.schedule_mode,old_row.schedule_slots,old_row.starts_on,old_row.ends_on) IS DISTINCT FROM (mode_value,slots_value,start_value,end_value);
  END IF;
  IF p_id IS NOT NULL AND event_status = 'archived' AND old_row.status = 'draft' AND old_row.schedule_slots = '[]'::jsonb AND NOT EXISTS (SELECT 1 FROM public.telegram_event_history WHERE event_id=p_id) AND NOT EXISTS (SELECT 1 FROM public.telegram_event_social_jobs WHERE event_id=p_id) THEN
    DELETE FROM public.telegram_event_contents WHERE event_id=p_id;
    DELETE FROM public.telegram_events WHERE id=p_id;
    RETURN p_id;
  END IF;
  IF NOT public.telegram_event_schedule_valid_v1(mode_value,slots_value,start_value,end_value) AND NOT (event_status = 'draft' AND slots_value = '[]'::jsonb AND start_value IS NULL AND end_value IS NULL) THEN
    RAISE EXCEPTION 'EVENT_INVALID_SCHEDULE';
  END IF;
  IF event_status = 'active' THEN
    IF p_id IS NOT NULL AND old_row.status = 'active' AND NOT changed_schedule THEN
      next_value := old_row.next_publish_at;
    ELSE
      next_value := public.telegram_event_next_publish_v1(mode_value,slots_value,start_value,end_value,statement_timestamp());
    END IF;
    IF next_value IS NULL THEN RAISE EXCEPTION 'EVENT_NO_FUTURE_SLOT'; END IF;
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.telegram_events(name,audience,status,schedule_mode,schedule_slots,starts_on,ends_on,next_publish_at)
    VALUES (p_event->>'name',p_event->>'audience',event_status,mode_value,slots_value,start_value,end_value,next_value) RETURNING id INTO event_id_value;
  ELSE
    event_id_value := p_id;
    UPDATE public.telegram_events SET name=p_event->>'name',audience=p_event->>'audience',status=event_status,schedule_mode=mode_value,schedule_slots=slots_value,starts_on=start_value,ends_on=end_value,next_publish_at=next_value,revision=revision+1 WHERE id=p_id;
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_contents) LOOP
    IF item ? 'platforms' THEN
      selected:=item->'platforms';
      IF jsonb_typeof(selected) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'EVENT_SOCIAL_PLATFORM_INVALID'; END IF;
      IF jsonb_array_length(selected)>4 OR EXISTS(SELECT 1 FROM jsonb_array_elements(selected) x WHERE jsonb_typeof(x)<>'string' OR x #>> '{}' NOT IN ('telegram','facebook','instagram','threads')) OR (SELECT count(DISTINCT x) FROM jsonb_array_elements(selected) x)<>jsonb_array_length(selected) THEN RAISE EXCEPTION 'EVENT_SOCIAL_PLATFORM_INVALID'; END IF;
    END IF;
    INSERT INTO public.telegram_event_contents(event_id,language,enabled,message,image_url,image_key,button_label,button_url)
    VALUES (event_id_value,item->>'language',(item->>'enabled')::boolean,item->>'message',item->>'image_url',item->>'image_key',item->>'button_label',item->>'button_url')
    ON CONFLICT (event_id,language) DO UPDATE SET enabled=EXCLUDED.enabled,message=EXCLUDED.message,image_url=EXCLUDED.image_url,image_key=EXCLUDED.image_key,button_label=EXCLUDED.button_label,button_url=EXCLUDED.button_url;
    IF item ? 'platforms' THEN
      DELETE FROM public.telegram_event_social_platforms WHERE event_id=event_id_value AND language=item->>'language';
      INSERT INTO public.telegram_event_social_platforms(event_id,language,platform)
      SELECT event_id_value,item->>'language',p FROM jsonb_array_elements_text(selected) p WHERE p<>'telegram';
      IF selected ? 'telegram' THEN
        DELETE FROM public.telegram_event_telegram_opt_out WHERE event_id=event_id_value AND language=item->>'language';
      ELSE
        INSERT INTO public.telegram_event_telegram_opt_out(event_id,language) VALUES(event_id_value,item->>'language') ON CONFLICT DO NOTHING;
      END IF;
    END IF;
  END LOOP;
  IF event_status = 'active' THEN
    IF NOT EXISTS (SELECT 1 FROM public.telegram_event_contents c WHERE c.event_id=event_id_value AND c.enabled) THEN RAISE EXCEPTION 'EVENT_NO_ENABLED_CONTENT'; END IF;
    IF EXISTS (SELECT 1 FROM public.telegram_event_contents c LEFT JOIN public.telegram_event_channels ch ON ch.language=c.language WHERE c.event_id=event_id_value AND c.enabled AND public.telegram_event_telegram_enabled_v7(c.event_id,c.language) AND (ch.language IS NULL OR ((ch.enabled IS DISTINCT FROM true OR ch.channel_id IS NULL) AND ch.group_id IS NULL))) THEN RAISE EXCEPTION 'EVENT_CHANNEL_NOT_READY'; END IF;
    IF EXISTS(SELECT 1 FROM public.telegram_event_contents c WHERE c.event_id=event_id_value AND c.enabled AND NOT public.telegram_event_telegram_enabled_v7(c.event_id,c.language) AND NOT EXISTS(SELECT 1 FROM public.telegram_event_social_platforms p WHERE p.event_id=c.event_id AND p.language=c.language)) THEN RAISE EXCEPTION 'EVENT_SOCIAL_PLATFORM_REQUIRED'; END IF;
    IF EXISTS(SELECT 1 FROM public.telegram_event_social_platforms p JOIN public.telegram_event_contents c ON c.event_id=p.event_id AND c.language=p.language WHERE p.event_id=event_id_value AND c.enabled AND NOT EXISTS(
      SELECT 1 FROM public.telegram_event_social_targets t JOIN public.social_media_connections a ON a.id=t.connection_id AND a.owner_type='admin' AND a.owner_id='shadow' AND a.platform=t.platform
      JOIN public.social_media_bot_assignments b ON b.connection_id=a.id AND b.owner_type='admin' AND b.owner_id='shadow' AND b.bot_key='event'
      WHERE t.language=p.language AND t.platform=p.platform AND a.status='connected' AND a.token_ciphertext IS NOT NULL AND (a.token_expires_at>statement_timestamp() OR (a.platform='facebook' AND a.token_expires_at IS NULL))
    )) THEN RAISE EXCEPTION 'EVENT_SOCIAL_TARGET_NOT_READY'; END IF;
  END IF;
  RETURN event_id_value;
END;
$$;

CREATE OR REPLACE FUNCTION public.telegram_event_platform_detail_v7(p_event uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
SELECT jsonb_build_object('id',e.id,'name',e.name,'audience',e.audience,'status',e.status,'schedule_mode',e.schedule_mode,'schedule_slots',e.schedule_slots,'starts_on',e.starts_on,'ends_on',e.ends_on,'next_publish_at',e.next_publish_at,'revision',e.revision,'created_at',e.created_at,'updated_at',e.updated_at,'contents',coalesce((SELECT jsonb_agg(jsonb_build_object('language',c.language,'enabled',c.enabled,'message',c.message,'image_url',c.image_url,'image_key',c.image_key,'button_label',c.button_label,'button_url',c.button_url,'updated_at',c.updated_at,'platforms',to_jsonb(array_cat(CASE WHEN public.telegram_event_telegram_enabled_v7(c.event_id,c.language) THEN ARRAY['telegram']::text[] ELSE ARRAY[]::text[] END,ARRAY(SELECT p.platform FROM public.telegram_event_social_platforms p WHERE p.event_id=c.event_id AND p.language=c.language ORDER BY p.platform)))) ORDER BY c.language) FROM public.telegram_event_contents c WHERE c.event_id=e.id),'[]'::jsonb))
FROM public.telegram_events e WHERE e.id=p_event AND e.status<>'archived';
$$;
CREATE INDEX IF NOT EXISTS telegram_event_history_lang_created_v7_idx ON public.telegram_event_history(language,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS telegram_event_social_history_lang_created_v7_idx ON public.telegram_event_social_jobs(language,created_at DESC,id DESC);
CREATE OR REPLACE FUNCTION public.telegram_event_history_v7(p_language text,p_platform text,p_status text,p_days integer,p_page integer,p_event uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE cutoff timestamptz; result jsonb;
BEGIN
  IF p_language IS NULL OR p_language NOT IN ('km','en','zh','ja','ko') OR p_platform IS NULL OR p_platform NOT IN ('all','telegram','facebook','instagram','threads') OR p_status IS NULL OR p_status NOT IN ('all','pending','sending','retry','sent','failed','skipped','uncertain','cancelled') OR p_days IS NULL OR p_days NOT IN (1,7,30) OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'EVENT_HISTORY_INVALID'; END IF;
  cutoff:=(((statement_timestamp() AT TIME ZONE 'Asia/Phnom_Penh')::date-(p_days-1))::timestamp AT TIME ZONE 'Asia/Phnom_Penh');
  WITH records AS (
    SELECT h.id,h.event_id,h.language,'telegram'::text AS platform,h.destination_kind,h.channel_id AS destination_id,NULL::uuid AS connection_id,NULL::text AS destination_name,h.job_kind,h.scheduled_at,h.status,h.attempts,h.telegram_message_id::text AS external_post_id,h.error_code,h.error_message,h.created_at,h.finished_at
    FROM public.telegram_event_history h WHERE p_platform IN ('all','telegram') AND h.language=p_language AND h.created_at>=cutoff AND (p_event IS NULL OR h.event_id=p_event) AND (p_status='all' OR h.status=p_status)
    UNION ALL
    SELECT j.id,j.event_id,j.language,j.platform,'account'::text,a.external_id,j.connection_id,a.display_name,j.job_kind,j.scheduled_at,j.status,j.attempts,j.external_post_id,j.error_code,NULL::text,j.created_at,j.finished_at
    FROM public.telegram_event_social_jobs j JOIN public.social_media_connections a ON a.id=j.connection_id AND a.owner_type='admin' AND a.owner_id='shadow' AND a.platform=j.platform
    WHERE p_platform IN ('all',j.platform) AND j.language=p_language AND j.created_at>=cutoff AND (p_event IS NULL OR j.event_id=p_event) AND (p_status='all' OR j.status=p_status)
  ), selected AS (SELECT * FROM records ORDER BY created_at DESC,id DESC,platform LIMIT 11 OFFSET ((p_page-1)*10)), visible AS (SELECT * FROM selected ORDER BY created_at DESC,id DESC,platform LIMIT 10)
  SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.created_at DESC,v.id DESC,v.platform) FROM visible v),'[]'::jsonb),'page',p_page,'has_more',(SELECT count(*)>10 FROM selected)) INTO result;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.telegram_event_telegram_enabled_v7(uuid,text),public.telegram_event_admin_save_v7(uuid,bigint,jsonb,jsonb),public.telegram_event_platform_detail_v7(uuid),public.telegram_event_history_v7(text,text,text,integer,integer,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_event_telegram_enabled_v7(uuid,text),public.telegram_event_admin_save_v7(uuid,bigint,jsonb,jsonb),public.telegram_event_platform_detail_v7(uuid),public.telegram_event_history_v7(text,text,text,integer,integer,uuid) TO service_role;
COMMIT;
