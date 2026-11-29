BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE IF NOT EXISTS public.social_tiktok_post_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_key text NOT NULL CHECK(client_key ~ '^[A-Za-z0-9_-]{1,128}$'),
  account_id uuid NOT NULL,
  request_id uuid NOT NULL,
  actor_id text NOT NULL CHECK(char_length(trim(actor_id)) BETWEEN 1 AND 128 AND char_length(actor_id)<=128),
  source_id uuid NOT NULL,
  source_revision text NOT NULL CHECK(char_length(source_revision) BETWEEN 1 AND 64),
  source text NOT NULL CHECK(source IN ('promotion','event')),
  language text NOT NULL CHECK(language IN ('km','en','zh','ja','ko')),
  media jsonb NOT NULL CHECK(jsonb_typeof(media)='object' AND octet_length(media::text)<=100000),
  approved_digest text NOT NULL CHECK(approved_digest ~ '^[0-9a-f]{64}$'),
  approved_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','uploading','processing','awaiting_user','published','failed','needs_review','cancelled')),
  publish_id text CHECK(publish_id ~ '^[A-Za-z0-9_.~-]{1,64}$'),
  provider_status text CHECK(provider_status ~ '^[A-Za-z0-9_]{1,100}$'),
  error_code text CHECK(error_code ~ '^[A-Za-z0-9_]{1,100}$'),
  provider_code text CHECK(provider_code ~ '^[A-Za-z0-9_]{1,100}$'),
  log_id text CHECK(log_id ~ '^[A-Za-z0-9_.~-]{1,64}$'),
  poll_attempts integer NOT NULL DEFAULT 0 CHECK(poll_attempts BETWEEN 0 AND 500),
  lease_id uuid,
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(client_key,account_id,request_id),
  CHECK(expires_at>approved_at),
  CHECK((lease_id IS NULL)=(lease_until IS NULL)),
  CHECK(status<>'uploading' OR lease_id IS NOT NULL),
  CHECK(status IN ('uploading','processing','awaiting_user') OR lease_id IS NULL),
  CHECK(status NOT IN ('queued','uploading') OR publish_id IS NULL),
  CHECK(status NOT IN ('processing','awaiting_user','published') OR publish_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS social_tiktok_post_due_v14_idx ON public.social_tiktok_post_jobs(client_key,available_at,id) WHERE status IN ('queued','processing','awaiting_user');
CREATE INDEX IF NOT EXISTS social_tiktok_post_lease_v14_idx ON public.social_tiktok_post_jobs(client_key,lease_until,id) WHERE lease_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS social_tiktok_post_history_v14_idx ON public.social_tiktok_post_jobs(client_key,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS social_tiktok_post_duplicate_v14_idx ON public.social_tiktok_post_jobs(client_key,account_id,approved_digest) WHERE status IN ('queued','uploading','processing','awaiting_user','needs_review');
CREATE UNIQUE INDEX IF NOT EXISTS social_tiktok_post_provider_id_v14_idx ON public.social_tiktok_post_jobs(client_key,account_id,publish_id) WHERE publish_id IS NOT NULL;
ALTER TABLE public.social_tiktok_post_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.social_tiktok_post_jobs FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.social_tiktok_post_jobs TO service_role;

CREATE OR REPLACE FUNCTION public.social_tiktok_post_enqueue_v14(p_client text,p_job jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  j public.social_tiktok_post_jobs%ROWTYPE;
  a uuid;
  r uuid;
  s uuid;
  approved timestamptz;
  revision_time timestamptz;
  t timestamptz:=clock_timestamp();
  m jsonb;
BEGIN
  IF p_client IS NULL OR p_client !~ '^[A-Za-z0-9_-]{1,128}$' OR jsonb_typeof(p_job) IS DISTINCT FROM 'object' OR octet_length(p_job::text)>110000 THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_QUEUE_INPUT_INVALID'; END IF;
  IF NOT (p_job ?& ARRAY['account_id','request_id','actor_id','source_id','source_revision','source','language','media','approved_digest','approved_at']) OR (p_job-ARRAY['account_id','request_id','actor_id','source_id','source_revision','source','language','media','approved_digest','approved_at'])<>'{}'::jsonb THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_QUEUE_INPUT_INVALID'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_each(p_job) x WHERE x.key<>'media' AND jsonb_typeof(x.value)<>'string') THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_QUEUE_INPUT_INVALID'; END IF;
  a:=(p_job->>'account_id')::uuid; r:=(p_job->>'request_id')::uuid; s:=(p_job->>'source_id')::uuid;
  approved:=(p_job->>'approved_at')::timestamptz; revision_time:=(p_job->>'source_revision')::timestamptz;
  m:=p_job->'media';
  IF NOT isfinite(approved) OR NOT isfinite(revision_time) OR p_job->>'approved_digest' !~ '^[0-9a-f]{64}$' OR p_job->>'source' NOT IN ('promotion','event') OR p_job->>'language' NOT IN ('km','en','zh','ja','ko') OR char_length(trim(p_job->>'actor_id')) NOT BETWEEN 1 AND 128 OR char_length(p_job->>'actor_id')>128 OR char_length(p_job->>'source_revision')>64 OR jsonb_typeof(m) IS DISTINCT FROM 'object' OR m->>'source' IS DISTINCT FROM p_job->>'source' OR m->>'language' IS DISTINCT FROM p_job->>'language' THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_QUEUE_INPUT_INVALID'; END IF;
  IF jsonb_typeof(m->'title') IS DISTINCT FROM 'string' OR char_length(m->>'title')>90 OR jsonb_typeof(m->'description') IS DISTINCT FROM 'string' OR char_length(m->>'description')>4000 THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_QUEUE_INPUT_INVALID'; END IF;
  IF m->>'mediaType'='photo' THEN
    IF (m-ARRAY['source','language','mediaType','title','description','photos','coverIndex'])<>'{}'::jsonb OR jsonb_typeof(m->'photos') IS DISTINCT FROM 'array' OR jsonb_typeof(m->'coverIndex') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_QUEUE_INPUT_INVALID'; END IF;
    IF jsonb_array_length(m->'photos') NOT BETWEEN 1 AND 35 OR (m->>'coverIndex') !~ '^[0-9]{1,2}$' OR (m->>'coverIndex')::integer>=jsonb_array_length(m->'photos') OR EXISTS(SELECT 1 FROM jsonb_array_elements(m->'photos') x WHERE jsonb_typeof(x)<>'string' OR length(x#>>'{}')>2048 OR x#>>'{}' !~ '^https://') THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_QUEUE_INPUT_INVALID'; END IF;
  ELSIF m->>'mediaType'='video' THEN
    IF (m-ARRAY['source','language','mediaType','title','description','videoUrl'])<>'{}'::jsonb OR jsonb_typeof(m->'videoUrl') IS DISTINCT FROM 'string' OR char_length(m->>'videoUrl')>2048 OR m->>'videoUrl' !~ '^https://' OR m->>'title'<>'' OR m->>'description'<>'' THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_QUEUE_INPUT_INVALID'; END IF;
  ELSE RAISE EXCEPTION 'SOCIAL_TIKTOK_QUEUE_INPUT_INVALID'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('shadow-tiktok-post:'||p_client||':'||a::text,0));
  SELECT * INTO j FROM public.social_tiktok_post_jobs WHERE client_key=p_client AND account_id=a AND request_id=r;
  IF FOUND THEN
    IF j.actor_id IS DISTINCT FROM p_job->>'actor_id' OR j.source_id IS DISTINCT FROM s OR j.source_revision IS DISTINCT FROM p_job->>'source_revision' OR j.approved_digest IS DISTINCT FROM p_job->>'approved_digest' OR j.media IS DISTINCT FROM m THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_REQUEST_CONFLICT'; END IF;
    RETURN jsonb_build_object('id',j.id,'created',false);
  END IF;
  IF approved<t-interval '15 minutes' OR approved>t+interval '30 seconds' THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_APPROVAL_EXPIRED'; END IF;
  PERFORM 1 FROM public.social_tiktok_admin_connections c WHERE c.id=a AND c.client_key=p_client AND c.refresh_state='ready' AND c.token_expires_at>clock_timestamp() AND c.refresh_expires_at>clock_timestamp() AND (p_job->>'source'<>'promotion' OR c.promotion_language=p_job->>'language') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_ACCOUNT_UNAVAILABLE'; END IF;
  SELECT * INTO j FROM public.social_tiktok_post_jobs WHERE client_key=p_client AND account_id=a AND approved_digest=p_job->>'approved_digest' AND status IN ('queued','uploading','processing','awaiting_user','needs_review') ORDER BY created_at DESC LIMIT 1;
  IF FOUND THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_DUPLICATE_PENDING'; END IF;
  INSERT INTO public.social_tiktok_post_jobs(client_key,account_id,request_id,actor_id,source_id,source_revision,source,language,media,approved_digest,approved_at,expires_at)
  VALUES(p_client,a,r,p_job->>'actor_id',s,p_job->>'source_revision',p_job->>'source',p_job->>'language',m,p_job->>'approved_digest',least(approved,t),t+interval '24 hours') RETURNING * INTO j;
  RETURN jsonb_build_object('id',j.id,'created',true);
END;
$$;

CREATE OR REPLACE FUNCTION public.social_tiktok_post_claim_v14(p_client text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE j public.social_tiktok_post_jobs%ROWTYPE; t timestamptz:=clock_timestamp(); phase text;
BEGIN
  IF p_client IS NULL OR p_client !~ '^[A-Za-z0-9_-]{1,128}$' THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_CLIENT_INVALID'; END IF;
  WITH stale AS (
    SELECT id FROM public.social_tiktok_post_jobs WHERE client_key=p_client AND status='uploading' AND lease_until<=t ORDER BY lease_until,id LIMIT 50 FOR UPDATE SKIP LOCKED
  ) UPDATE public.social_tiktok_post_jobs x SET status='needs_review',lease_id=NULL,lease_until=NULL,error_code='SOCIAL_TIKTOK_UPLOAD_LEASE_EXPIRED',updated_at=t FROM stale WHERE x.id=stale.id;
  WITH stale AS (
    SELECT id FROM public.social_tiktok_post_jobs WHERE client_key=p_client AND status='queued' AND (approved_at<=t-interval '15 minutes' OR expires_at<=t OR NOT EXISTS(SELECT 1 FROM public.social_tiktok_admin_connections c WHERE c.id=account_id AND c.client_key=p_client)) ORDER BY available_at,id LIMIT 50 FOR UPDATE SKIP LOCKED
  ) UPDATE public.social_tiktok_post_jobs x SET status='cancelled',error_code='SOCIAL_TIKTOK_APPROVAL_OR_ACCOUNT_EXPIRED',updated_at=t FROM stale WHERE x.id=stale.id;
  WITH stale AS (
    SELECT id FROM public.social_tiktok_post_jobs WHERE client_key=p_client AND status IN ('processing','awaiting_user') AND (lease_until IS NULL OR lease_until<=t) AND (expires_at<=t OR poll_attempts>=240 OR NOT EXISTS(SELECT 1 FROM public.social_tiktok_admin_connections c WHERE c.id=account_id AND c.client_key=p_client)) ORDER BY available_at,id LIMIT 50 FOR UPDATE SKIP LOCKED
  ) UPDATE public.social_tiktok_post_jobs x SET status='needs_review',lease_id=NULL,lease_until=NULL,error_code='SOCIAL_TIKTOK_STATUS_WINDOW_EXPIRED',updated_at=t FROM stale WHERE x.id=stale.id;
  SELECT x.* INTO j FROM public.social_tiktok_post_jobs x JOIN public.social_tiktok_admin_connections c ON c.id=x.account_id AND c.client_key=x.client_key
  WHERE x.client_key=p_client AND x.status IN ('queued','processing','awaiting_user') AND x.available_at<=t AND x.expires_at>t AND (x.lease_until IS NULL OR x.lease_until<=t) AND x.poll_attempts<240
    AND c.refresh_state='ready' AND c.token_expires_at>t AND c.refresh_expires_at>t
    AND (x.status<>'queued' OR (x.approved_at>t-interval '15 minutes' AND (x.source<>'promotion' OR c.promotion_language=x.language)))
  ORDER BY x.available_at,x.id LIMIT 1 FOR UPDATE OF x SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  phase:=CASE WHEN j.status='queued' THEN 'upload' ELSE 'status' END;
  UPDATE public.social_tiktok_post_jobs SET status=CASE WHEN phase='upload' THEN 'uploading' ELSE status END,lease_id=gen_random_uuid(),lease_until=t+interval '90 seconds',poll_attempts=poll_attempts+CASE WHEN phase='status' THEN 1 ELSE 0 END,updated_at=t WHERE id=j.id RETURNING * INTO j;
  RETURN (to_jsonb(j)-'client_key'-'actor_id'-'request_id')||jsonb_build_object('phase',phase);
END;
$$;

CREATE OR REPLACE FUNCTION public.social_tiktok_post_finish_v14(p_client text,p_id uuid,p_lease uuid,p_state text,p_publish text,p_provider_status text,p_error text,p_provider_code text,p_log_id text,p_retry_seconds integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE j public.social_tiktok_post_jobs%ROWTYPE; t timestamptz:=clock_timestamp(); pending boolean;
BEGIN
  IF p_client IS NULL OR p_id IS NULL OR p_lease IS NULL OR p_state IS NULL OR p_state NOT IN ('processing','awaiting_user','published','failed','needs_review','cancelled') THEN RETURN false; END IF;
  pending:=p_state IN ('processing','awaiting_user');
  IF (p_publish IS NOT NULL AND p_publish !~ '^[A-Za-z0-9_.~-]{1,64}$') OR (p_provider_status IS NOT NULL AND p_provider_status !~ '^[A-Za-z0-9_]{1,100}$') OR (p_error IS NOT NULL AND p_error !~ '^[A-Za-z0-9_]{1,100}$') OR (p_provider_code IS NOT NULL AND p_provider_code !~ '^[A-Za-z0-9_]{1,100}$') OR (p_log_id IS NOT NULL AND p_log_id !~ '^[A-Za-z0-9_.~-]{1,64}$') THEN RETURN false; END IF;
  IF (pending AND (p_publish IS NULL OR p_retry_seconds IS NULL OR p_retry_seconds NOT BETWEEN 15 AND 3600)) OR (NOT pending AND p_retry_seconds IS NOT NULL) OR (p_state='published' AND p_publish IS NULL) THEN RETURN false; END IF;
  SELECT * INTO j FROM public.social_tiktok_post_jobs WHERE client_key=p_client AND id=p_id AND lease_id=p_lease AND lease_until>t FOR UPDATE;
  IF NOT FOUND OR j.status NOT IN ('uploading','processing','awaiting_user') THEN RETURN false; END IF;
  IF j.status='uploading' THEN
    IF p_state IN ('awaiting_user','published') OR (p_state<>'processing' AND p_publish IS NOT NULL) THEN RETURN false; END IF;
  ELSE
    IF j.publish_id IS DISTINCT FROM p_publish OR p_state='cancelled' THEN RETURN false; END IF;
  END IF;
  IF p_state='published' AND p_provider_status IS DISTINCT FROM 'PUBLISH_COMPLETE' THEN RETURN false; END IF;
  UPDATE public.social_tiktok_post_jobs SET status=p_state,publish_id=p_publish,provider_status=coalesce(p_provider_status,provider_status),error_code=p_error,provider_code=p_provider_code,log_id=coalesce(p_log_id,log_id),available_at=CASE WHEN pending THEN t+make_interval(secs=>p_retry_seconds) ELSE available_at END,lease_id=NULL,lease_until=NULL,updated_at=t WHERE id=j.id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.social_tiktok_post_history_v14(p_client text,p_source text,p_language text,p_status text,p_days integer,p_page integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE result jsonb; cutoff timestamptz;
BEGIN
  IF p_client IS NULL OR p_client !~ '^[A-Za-z0-9_-]{1,128}$' OR p_source IS NULL OR p_source NOT IN ('all','promotion','event') OR p_language IS NULL OR p_language NOT IN ('all','km','en','zh','ja','ko') OR p_status IS NULL OR p_status NOT IN ('all','queued','uploading','processing','awaiting_user','published','failed','needs_review','cancelled') OR p_days IS NULL OR p_days NOT IN (1,7,30) OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'SOCIAL_TIKTOK_HISTORY_FILTER_INVALID'; END IF;
  cutoff:=(((now() AT TIME ZONE 'Asia/Phnom_Penh')::date-(p_days-1))::timestamp AT TIME ZONE 'Asia/Phnom_Penh');
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.id DESC),'[]'::jsonb) INTO result FROM (
    SELECT j.id,j.source_id,j.source,j.language,j.status,c.display_name AS account_name,j.publish_id,j.provider_status,j.error_code,j.provider_code,j.log_id,j.created_at,j.updated_at
    FROM public.social_tiktok_post_jobs j LEFT JOIN public.social_tiktok_admin_connections c ON c.id=j.account_id AND c.client_key=j.client_key
    WHERE j.client_key=p_client AND j.created_at>=cutoff AND (p_source='all' OR j.source=p_source) AND (p_language='all' OR j.language=p_language) AND (p_status='all' OR j.status=p_status)
    ORDER BY j.created_at DESC,j.id DESC LIMIT 11 OFFSET ((p_page-1)*10)
  ) q;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.social_tiktok_post_enqueue_v14(text,jsonb),public.social_tiktok_post_claim_v14(text),public.social_tiktok_post_finish_v14(text,uuid,uuid,text,text,text,text,text,text,integer),public.social_tiktok_post_history_v14(text,text,text,text,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.social_tiktok_post_enqueue_v14(text,jsonb),public.social_tiktok_post_claim_v14(text),public.social_tiktok_post_finish_v14(text,uuid,uuid,text,text,text,text,text,text,integer),public.social_tiktok_post_history_v14(text,text,text,text,integer,integer) TO service_role;
COMMIT;
