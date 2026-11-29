BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.telegram_event_prepare_v8(p_social boolean) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  e public.telegram_events%ROWTYPE;
  t timestamptz := statement_timestamp();
  next_value timestamptz;
  cutoff timestamptz := t - interval '15 minutes';
  prepared integer := 0;
BEGIN
  WITH stale AS (
    SELECT id FROM public.telegram_event_history
    WHERE status='sending' AND lease_until<=t ORDER BY lease_until,id LIMIT 50 FOR UPDATE SKIP LOCKED
  ) UPDATE public.telegram_event_history h SET status='uncertain',lease_id=NULL,lease_until=NULL,
      error_code='LEASE_EXPIRED',error_message='Delivery outcome unknown; review channel before retrying',finished_at=t
    FROM stale WHERE h.id=stale.id;
  WITH stale AS (
    SELECT id FROM public.telegram_event_history
    WHERE status IN ('pending','retry') AND expires_at<=t ORDER BY available_at,id LIMIT 50 FOR UPDATE SKIP LOCKED
  ) UPDATE public.telegram_event_history h SET status='skipped',error_code='EXPIRED',error_message='Publish window expired',finished_at=t
    FROM stale WHERE h.id=stale.id;
  FOR e IN SELECT * FROM public.telegram_events WHERE status='active' AND next_publish_at<=t
    ORDER BY next_publish_at,id LIMIT 20 FOR UPDATE SKIP LOCKED
  LOOP
    INSERT INTO public.telegram_event_history(event_id,language,channel_id,destination_kind,job_kind,job_key,scheduled_at,available_at,expires_at,status,error_code,error_message,finished_at)
    SELECT e.id,c.language,d.chat_id,d.kind,'scheduled','slot:'||to_char(e.next_publish_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI"Z"'),
      e.next_publish_at,t,e.next_publish_at+interval '15 minutes',
      CASE WHEN e.next_publish_at<=cutoff OR d.chat_id IS NULL THEN 'skipped' ELSE 'pending' END,
      CASE WHEN e.next_publish_at<=cutoff THEN 'MISSED_SLOT' WHEN d.chat_id IS NULL THEN 'CHANNEL_DISABLED' END,
      CASE WHEN e.next_publish_at<=cutoff THEN 'Publish window expired' WHEN d.chat_id IS NULL THEN 'No Telegram destination configured' END,
      CASE WHEN e.next_publish_at<=cutoff OR d.chat_id IS NULL THEN t END
    FROM public.telegram_event_contents c JOIN public.telegram_event_channels ch ON ch.language=c.language
    CROSS JOIN LATERAL (
      SELECT v.kind,v.chat_id FROM (VALUES ('channel',CASE WHEN ch.enabled THEN ch.channel_id END),('group',ch.group_id)) AS v(kind,chat_id) WHERE v.chat_id IS NOT NULL
      UNION ALL SELECT 'channel',NULL::text WHERE (NOT ch.enabled OR ch.channel_id IS NULL) AND ch.group_id IS NULL
    ) d
    WHERE c.event_id=e.id AND c.enabled AND public.telegram_event_telegram_enabled_v7(c.event_id,c.language)
    ON CONFLICT DO NOTHING;
    IF p_social IS TRUE THEN
      PERFORM public.telegram_event_social_enqueue_v6(e.id,e.next_publish_at);
    END IF;
    next_value:=public.telegram_event_next_publish_v1(e.schedule_mode,e.schedule_slots,e.starts_on,e.ends_on,greatest(e.next_publish_at,cutoff));
    UPDATE public.telegram_events SET next_publish_at=next_value,
      status=CASE WHEN next_value IS NULL THEN 'completed' ELSE 'active' END,
      revision=revision+CASE WHEN next_value IS NULL THEN 1 ELSE 0 END WHERE id=e.id;
    prepared:=prepared+1;
  END LOOP;
  RETURN prepared;
END;
$$;

CREATE OR REPLACE FUNCTION public.telegram_event_manual_v8(p_event uuid,p_language text,p_request uuid,p_social boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  e public.telegram_events%ROWTYPE;
  ch public.telegram_event_channels%ROWTYPE;
  t timestamptz:=statement_timestamp();
  job uuid;
  telegram_selected boolean;
  social_selected boolean;
BEGIN
  IF p_event IS NULL OR p_request IS NULL OR p_language IS NULL OR p_language NOT IN ('km','en','zh','ko','ja') THEN RAISE EXCEPTION 'EVENT_INVALID_INPUT'; END IF;
  SELECT * INTO e FROM public.telegram_events WHERE id=p_event FOR UPDATE;
  IF NOT FOUND OR e.status='archived' THEN RAISE EXCEPTION 'EVENT_NOT_FOUND'; END IF;
  SELECT id INTO job FROM public.telegram_event_history WHERE event_id=p_event AND language=p_language AND job_key='manual:'||p_request::text ORDER BY destination_kind LIMIT 1;
  IF FOUND THEN RETURN job; END IF;
  SELECT id INTO job FROM public.telegram_event_social_jobs WHERE event_id=p_event AND language=p_language AND job_key='manual:'||p_request::text ORDER BY id LIMIT 1;
  IF FOUND THEN RETURN job; END IF;
  IF e.status NOT IN ('active','paused','completed') THEN RAISE EXCEPTION 'EVENT_INVALID_STATUS'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.telegram_event_contents WHERE event_id=p_event AND language=p_language AND enabled) THEN RAISE EXCEPTION 'EVENT_NO_ENABLED_CONTENT'; END IF;
  telegram_selected:=public.telegram_event_telegram_enabled_v7(p_event,p_language);
  social_selected:=EXISTS(SELECT 1 FROM public.telegram_event_social_platforms WHERE event_id=p_event AND language=p_language);
  IF NOT telegram_selected AND NOT social_selected THEN RAISE EXCEPTION 'EVENT_SOCIAL_PLATFORM_REQUIRED'; END IF;
  IF social_selected AND p_social IS DISTINCT FROM true THEN RAISE EXCEPTION 'EVENT_SOCIAL_DISABLED'; END IF;
  IF telegram_selected THEN
    SELECT * INTO ch FROM public.telegram_event_channels WHERE language=p_language;
    IF NOT FOUND OR ((NOT ch.enabled OR ch.channel_id IS NULL) AND ch.group_id IS NULL) THEN RAISE EXCEPTION 'EVENT_CHANNEL_NOT_READY'; END IF;
  END IF;
  IF social_selected AND EXISTS(
    SELECT 1 FROM public.telegram_event_social_platforms p WHERE p.event_id=p_event AND p.language=p_language AND NOT EXISTS(
      SELECT 1 FROM public.telegram_event_social_targets m
      JOIN public.social_media_connections a ON a.id=m.connection_id AND a.owner_type='admin' AND a.owner_id='shadow' AND a.platform=m.platform
      JOIN public.social_media_bot_assignments b ON b.connection_id=a.id AND b.owner_type='admin' AND b.owner_id='shadow' AND b.bot_key='event'
      WHERE m.language=p.language AND m.platform=p.platform AND a.status='connected' AND a.token_ciphertext IS NOT NULL AND (a.token_expires_at>t OR (a.platform='facebook' AND a.token_expires_at IS NULL))
    )
  ) THEN RAISE EXCEPTION 'EVENT_SOCIAL_TARGET_NOT_READY'; END IF;
  IF telegram_selected THEN
    INSERT INTO public.telegram_event_history(event_id,language,channel_id,destination_kind,job_kind,job_key,scheduled_at,available_at,expires_at)
    SELECT p_event,p_language,v.chat_id,v.kind,'manual','manual:'||p_request::text,t,t,t+interval '15 minutes'
    FROM (VALUES ('channel',CASE WHEN ch.enabled THEN ch.channel_id END),('group',ch.group_id)) v(kind,chat_id) WHERE v.chat_id IS NOT NULL;
  END IF;
  IF social_selected THEN
    PERFORM public.telegram_event_social_enqueue_v6(p_event,t,p_language,p_request);
    IF EXISTS(SELECT 1 FROM public.telegram_event_social_platforms p WHERE p.event_id=p_event AND p.language=p_language AND NOT EXISTS(SELECT 1 FROM public.telegram_event_social_jobs j WHERE j.event_id=p_event AND j.language=p_language AND j.platform=p.platform AND j.job_key='manual:'||p_request::text)) THEN RAISE EXCEPTION 'EVENT_SOCIAL_TARGET_NOT_READY'; END IF;
  END IF;
  SELECT id INTO job FROM public.telegram_event_history WHERE event_id=p_event AND language=p_language AND job_key='manual:'||p_request::text ORDER BY destination_kind LIMIT 1;
  IF FOUND THEN RETURN job; END IF;
  SELECT id INTO job FROM public.telegram_event_social_jobs WHERE event_id=p_event AND language=p_language AND job_key='manual:'||p_request::text ORDER BY id LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'EVENT_SOCIAL_TARGET_NOT_READY'; END IF;
  RETURN job;
END;
$$;

CREATE OR REPLACE FUNCTION public.telegram_event_claim_v1() RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  j public.telegram_event_history%ROWTYPE;
  e public.telegram_events%ROWTYPE;
  c public.telegram_event_contents%ROWTYPE;
  ch public.telegram_event_channels%ROWTYPE;
  t timestamptz := statement_timestamp();
  reason text;
  i integer;
BEGIN
  FOR i IN 1..20 LOOP
    SELECT * INTO j FROM public.telegram_event_history
      WHERE status IN ('pending','retry') AND available_at<=t AND expires_at>t
      ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT * INTO e FROM public.telegram_events WHERE id=j.event_id;
    SELECT * INTO c FROM public.telegram_event_contents WHERE event_id=j.event_id AND language=j.language;
    SELECT * INTO ch FROM public.telegram_event_channels WHERE language=j.language;
    reason:=NULL;
    IF e.status IS NULL OR e.status NOT IN ('active','completed','paused') OR (j.job_kind='scheduled' AND e.status='paused') THEN reason:='EVENT_INACTIVE';
    ELSIF j.job_kind='scheduled' AND public.telegram_event_next_publish_v1(e.schedule_mode,e.schedule_slots,e.starts_on,e.ends_on,j.scheduled_at-interval '1 millisecond') IS DISTINCT FROM j.scheduled_at THEN reason:='SCHEDULE_CHANGED';
    ELSIF c.enabled IS DISTINCT FROM true THEN reason:='LANGUAGE_DISABLED';
    ELSIF NOT public.telegram_event_telegram_enabled_v7(j.event_id,j.language) THEN reason:='TELEGRAM_NOT_SELECTED';
    ELSIF (j.destination_kind='channel' AND (ch.enabled IS DISTINCT FROM true OR ch.channel_id IS NULL OR ch.channel_id IS DISTINCT FROM j.channel_id)) OR (j.destination_kind='group' AND (ch.group_id IS NULL OR ch.group_id IS DISTINCT FROM j.channel_id)) THEN reason:='DESTINATION_CHANGED';
    ELSIF j.attempts>=5 THEN reason:='ATTEMPT_LIMIT'; END IF;
    IF reason IS NOT NULL THEN
      UPDATE public.telegram_event_history SET status='skipped',error_code=reason,finished_at=t WHERE id=j.id;
      CONTINUE;
    END IF;
    UPDATE public.telegram_event_history SET status='sending',attempts=attempts+1,lease_id=gen_random_uuid(),lease_until=t+interval '60 seconds',error_code=NULL,error_message=NULL
      WHERE id=j.id RETURNING * INTO j;
    RETURN jsonb_build_object('id',j.id,'event_id',j.event_id,'language',j.language,'channel_id',j.channel_id,'destination_kind',j.destination_kind,'attempts',j.attempts,'lease_id',j.lease_id,
      'expires_at',j.expires_at,'message',c.message,'image_url',c.image_url,'image_key',c.image_key,'button_label',c.button_label,'button_url',c.button_url,
      'photo_file_id',c.photo_file_id,'photo_bot_key',c.photo_bot_key);
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.telegram_event_prepare_v1() RETURNS integer
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
SELECT public.telegram_event_prepare_v8(false);
$$;
CREATE OR REPLACE FUNCTION public.telegram_event_manual_v1(p_event uuid,p_language text,p_request uuid) RETURNS uuid
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
SELECT public.telegram_event_manual_v8(p_event,p_language,p_request,false);
$$;
REVOKE ALL ON FUNCTION public.telegram_event_prepare_v8(boolean),public.telegram_event_manual_v8(uuid,text,uuid,boolean),public.telegram_event_prepare_v1(),public.telegram_event_manual_v1(uuid,text,uuid),public.telegram_event_claim_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_event_prepare_v8(boolean),public.telegram_event_manual_v8(uuid,text,uuid,boolean),public.telegram_event_prepare_v1(),public.telegram_event_manual_v1(uuid,text,uuid),public.telegram_event_claim_v1() TO service_role;
COMMIT;
