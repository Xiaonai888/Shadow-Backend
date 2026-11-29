BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS public.telegram_event_social_platforms (
  event_id uuid NOT NULL,
  language text NOT NULL,
  platform text NOT NULL CHECK(platform IN ('facebook','instagram','threads')),
  PRIMARY KEY(event_id,language,platform),
  FOREIGN KEY(event_id,language) REFERENCES public.telegram_event_contents(event_id,language) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS public.telegram_event_social_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.telegram_events(id) ON DELETE RESTRICT,
  language text NOT NULL CHECK(language IN ('km','en','zh','ja','ko')),
  platform text NOT NULL CHECK(platform IN ('facebook','instagram','threads')),
  connection_id uuid NOT NULL,
  owner_type text NOT NULL DEFAULT 'admin' CHECK(owner_type='admin'),
  owner_id text NOT NULL DEFAULT 'shadow' CHECK(owner_id='shadow'),
  job_kind text NOT NULL CHECK(job_kind IN ('scheduled','manual')),
  job_key text NOT NULL CHECK(char_length(job_key) BETWEEN 1 AND 200),
  scheduled_at timestamptz NOT NULL,
  available_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','skipped','uncertain','cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 30),
  lease_id uuid,
  lease_until timestamptz,
  container_id text CHECK(container_id ~ '^[0-9]{1,40}$'),
  external_post_id text CHECK(external_post_id ~ '^[0-9]{1,40}(_[0-9]{1,40})?$'),
  message text NOT NULL CHECK(char_length(message)<=4000),
  image_url text,
  image_key text,
  button_label text,
  button_url text,
  error_code text CHECK(error_code ~ '^[A-Z][A-Z0-9_]{1,100}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  FOREIGN KEY(connection_id,owner_type,owner_id) REFERENCES public.social_media_connections(id,owner_type,owner_id) ON DELETE RESTRICT,
  UNIQUE(event_id,language,platform,connection_id,job_key),
  CHECK(expires_at>=scheduled_at),
  CHECK(platform<>'facebook' OR container_id IS NULL),
  CHECK((status='sending' AND lease_id IS NOT NULL AND lease_until IS NOT NULL) OR (status<>'sending' AND lease_id IS NULL AND lease_until IS NULL)),
  CHECK((status IN ('sent','failed','skipped','uncertain','cancelled'))=(finished_at IS NOT NULL)),
  CHECK((status='sent')=(external_post_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS telegram_event_social_slot_v6_idx ON public.telegram_event_social_jobs(event_id,language,platform,connection_id,scheduled_at) WHERE job_kind='scheduled';
CREATE INDEX IF NOT EXISTS telegram_event_social_ready_v6_idx ON public.telegram_event_social_jobs(available_at,id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS telegram_event_social_lease_v6_idx ON public.telegram_event_social_jobs(lease_until,id) WHERE status='sending';
CREATE INDEX IF NOT EXISTS telegram_event_social_history_v6_idx ON public.telegram_event_social_jobs(created_at DESC,id);
ALTER TABLE public.telegram_event_social_platforms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_event_social_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_event_social_platforms,public.telegram_event_social_jobs FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,DELETE ON public.telegram_event_social_platforms TO service_role;
GRANT SELECT,INSERT,UPDATE ON public.telegram_event_social_jobs TO service_role;

CREATE OR REPLACE FUNCTION public.telegram_event_social_enqueue_v6(p_event uuid,p_slot timestamptz,p_language text DEFAULT NULL,p_request uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE e public.telegram_events%ROWTYPE; t timestamptz:=statement_timestamp(); n integer; kind text; key_value text;
BEGIN
  IF p_event IS NULL OR p_slot IS NULL OR (p_request IS NULL AND p_language IS NOT NULL) OR (p_request IS NOT NULL AND (p_language IS NULL OR p_language NOT IN ('km','en','zh','ja','ko'))) THEN RAISE EXCEPTION 'EVENT_SOCIAL_ENQUEUE_INVALID'; END IF;
  SELECT * INTO e FROM public.telegram_events WHERE id=p_event FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  IF p_request IS NULL THEN
    IF e.status<>'active' OR e.next_publish_at IS DISTINCT FROM p_slot OR p_slot>t OR p_slot<=t-interval '15 minutes' THEN RETURN 0; END IF;
    kind:='scheduled'; key_value:='slot:'||to_char(p_slot AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI"Z"');
  ELSE
    IF e.status NOT IN ('active','paused','completed') OR p_slot>t OR p_slot<t-interval '1 minute' THEN RETURN 0; END IF;
    IF EXISTS(SELECT 1 FROM public.telegram_event_social_jobs WHERE event_id=p_event AND language=p_language AND job_key='manual:'||p_request::text) THEN RETURN 0; END IF;
    kind:='manual'; key_value:='manual:'||p_request::text;
  END IF;
  INSERT INTO public.telegram_event_social_jobs(event_id,language,platform,connection_id,job_kind,job_key,scheduled_at,available_at,expires_at,message,image_url,image_key,button_label,button_url)
  SELECT e.id,c.language,p.platform,m.connection_id,kind,key_value,p_slot,t,p_slot+interval '15 minutes',c.message,c.image_url,c.image_key,c.button_label,c.button_url
  FROM public.telegram_event_contents c
  JOIN public.telegram_event_social_platforms p ON p.event_id=c.event_id AND p.language=c.language
  JOIN public.telegram_event_social_targets m ON m.language=p.language AND m.platform=p.platform
  JOIN public.social_media_connections a ON a.id=m.connection_id AND a.owner_type='admin' AND a.owner_id='shadow' AND a.platform=p.platform
  WHERE c.event_id=e.id AND c.enabled AND (p_language IS NULL OR c.language=p_language)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION public.telegram_event_social_cleanup_v6()
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE n integer; m integer; t timestamptz:=statement_timestamp();
BEGIN
  WITH stale AS (SELECT id FROM public.telegram_event_social_jobs WHERE status='sending' AND lease_until<=t ORDER BY lease_until,id LIMIT 50 FOR UPDATE SKIP LOCKED)
  UPDATE public.telegram_event_social_jobs j SET status='uncertain',lease_id=NULL,lease_until=NULL,error_code='EVENT_SOCIAL_LEASE_EXPIRED',finished_at=t FROM stale WHERE j.id=stale.id;
  GET DIAGNOSTICS n=ROW_COUNT;
  WITH stale AS (SELECT id FROM public.telegram_event_social_jobs WHERE status='pending' AND expires_at<=t ORDER BY available_at,id LIMIT 50 FOR UPDATE SKIP LOCKED)
  UPDATE public.telegram_event_social_jobs j SET status='skipped',error_code='EVENT_SOCIAL_EXPIRED',finished_at=t FROM stale WHERE j.id=stale.id;
  GET DIAGNOSTICS m=ROW_COUNT;
  RETURN n+m;
END;
$$;

CREATE OR REPLACE FUNCTION public.telegram_event_social_claim_v6()
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE j public.telegram_event_social_jobs%ROWTYPE; e public.telegram_events%ROWTYPE; c public.telegram_event_contents%ROWTYPE; a public.social_media_connections%ROWTYPE; t timestamptz:=statement_timestamp(); reason text; i integer;
BEGIN
  FOR i IN 1..20 LOOP
    SELECT * INTO j FROM public.telegram_event_social_jobs WHERE status='pending' AND available_at<=t AND expires_at>t ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT * INTO e FROM public.telegram_events WHERE id=j.event_id;
    SELECT * INTO c FROM public.telegram_event_contents WHERE event_id=j.event_id AND language=j.language;
    SELECT * INTO a FROM public.social_media_connections WHERE id=j.connection_id AND owner_type='admin' AND owner_id='shadow' AND platform=j.platform;
    reason:=NULL;
    IF e.status IS NULL OR e.status NOT IN ('active','completed','paused') OR (j.job_kind='scheduled' AND e.status='paused') THEN reason:='EVENT_SOCIAL_INACTIVE';
    ELSIF j.job_kind='scheduled' AND public.telegram_event_next_publish_v1(e.schedule_mode,e.schedule_slots,e.starts_on,e.ends_on,j.scheduled_at-interval '1 millisecond') IS DISTINCT FROM j.scheduled_at THEN reason:='EVENT_SOCIAL_SCHEDULE_CHANGED';
    ELSIF c.enabled IS DISTINCT FROM true OR (c.message,c.image_url,c.image_key,c.button_label,c.button_url) IS DISTINCT FROM (j.message,j.image_url,j.image_key,j.button_label,j.button_url) THEN reason:='EVENT_SOCIAL_CONTENT_CHANGED';
    ELSIF NOT EXISTS(SELECT 1 FROM public.telegram_event_social_platforms WHERE event_id=j.event_id AND language=j.language AND platform=j.platform) OR NOT EXISTS(SELECT 1 FROM public.telegram_event_social_targets WHERE language=j.language AND platform=j.platform AND connection_id=j.connection_id) THEN reason:='EVENT_SOCIAL_DESTINATION_CHANGED';
    ELSIF a.status IS DISTINCT FROM 'connected' OR a.token_ciphertext IS NULL OR (a.token_expires_at IS NULL AND j.platform<>'facebook') OR a.token_expires_at<=t OR NOT EXISTS(SELECT 1 FROM public.social_media_bot_assignments WHERE connection_id=j.connection_id AND owner_type='admin' AND owner_id='shadow' AND bot_key='event') THEN reason:='EVENT_SOCIAL_CONNECTION_UNAVAILABLE';
    ELSIF j.attempts>=30 THEN reason:='EVENT_SOCIAL_ATTEMPT_LIMIT'; END IF;
    IF reason IS NOT NULL THEN
      UPDATE public.telegram_event_social_jobs SET status='skipped',error_code=reason,finished_at=t WHERE id=j.id;
      CONTINUE;
    END IF;
    UPDATE public.telegram_event_social_jobs SET status='sending',attempts=attempts+1,lease_id=gen_random_uuid(),lease_until=t+interval '90 seconds',error_code=NULL WHERE id=j.id RETURNING * INTO j;
    RETURN jsonb_build_object('job',to_jsonb(j),'connection',jsonb_build_object('id',a.id,'owner_type',a.owner_type,'owner_id',a.owner_id,'platform',a.platform,'external_id',a.external_id,'status',a.status,'token_ciphertext',a.token_ciphertext,'token_expires_at',a.token_expires_at,'assigned',true));
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.telegram_event_social_finish_v6(p_id uuid,p_lease uuid,p_outcome text,p_container text DEFAULT NULL,p_post text DEFAULT NULL,p_code text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE j public.telegram_event_social_jobs%ROWTYPE; t timestamptz:=statement_timestamp();
BEGIN
  IF p_id IS NULL OR p_lease IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('container_created','pending','sent','failed','uncertain') OR (p_code IS NOT NULL AND p_code !~ '^[A-Z][A-Z0-9_]{1,100}$') THEN RETURN false; END IF;
  SELECT * INTO j FROM public.telegram_event_social_jobs WHERE id=p_id AND status='sending' AND lease_id=p_lease AND lease_until>t FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_outcome IN ('container_created','pending') THEN
    IF j.platform='facebook' OR p_container IS NULL OR p_container !~ '^[0-9]{1,40}$' OR p_post IS NOT NULL OR p_code IS NOT NULL OR (p_outcome='container_created' AND j.container_id IS NOT NULL) OR (p_outcome='pending' AND j.container_id IS DISTINCT FROM p_container) THEN RETURN false; END IF;
    UPDATE public.telegram_event_social_jobs SET status='pending',container_id=p_container,available_at=t+interval '30 seconds',lease_id=NULL,lease_until=NULL WHERE id=j.id;
  ELSE
    IF p_container IS NOT NULL OR (p_outcome='sent' AND (p_post IS NULL OR p_post !~ '^[0-9]{1,40}(_[0-9]{1,40})?$' OR p_code IS NOT NULL OR (j.platform<>'facebook' AND j.container_id IS NULL))) OR (p_outcome<>'sent' AND (p_post IS NOT NULL OR p_code IS NULL)) THEN RETURN false; END IF;
    UPDATE public.telegram_event_social_jobs SET status=p_outcome,external_post_id=p_post,error_code=p_code,finished_at=t,lease_id=NULL,lease_until=NULL WHERE id=j.id;
  END IF;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.telegram_event_social_next_due_v6()
RETURNS timestamptz LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
SELECT least((SELECT min(least(available_at,expires_at)) FROM public.telegram_event_social_jobs WHERE status='pending'),(SELECT min(lease_until) FROM public.telegram_event_social_jobs WHERE status='sending'));
$$;
REVOKE ALL ON FUNCTION public.telegram_event_social_enqueue_v6(uuid,timestamptz,text,uuid),public.telegram_event_social_cleanup_v6(),public.telegram_event_social_claim_v6(),public.telegram_event_social_finish_v6(uuid,uuid,text,text,text,text),public.telegram_event_social_next_due_v6() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_event_social_enqueue_v6(uuid,timestamptz,text,uuid),public.telegram_event_social_cleanup_v6(),public.telegram_event_social_claim_v6(),public.telegram_event_social_finish_v6(uuid,uuid,text,text,text,text),public.telegram_event_social_next_due_v6() TO service_role;
COMMIT;
