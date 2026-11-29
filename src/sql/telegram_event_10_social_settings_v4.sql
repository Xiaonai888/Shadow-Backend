BEGIN;

CREATE TABLE IF NOT EXISTS public.telegram_event_social_settings (
  language text NOT NULL CHECK (language IN ('km','en','zh','ja','ko')),
  platform text NOT NULL CHECK (platform IN ('facebook','instagram','threads')),
  connection_id uuid,
  owner_type text NOT NULL DEFAULT 'admin' CHECK (owner_type='admin'),
  owner_id text NOT NULL DEFAULT 'shadow' CHECK (owner_id='shadow'),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(language,platform),
  FOREIGN KEY(connection_id,owner_type,owner_id) REFERENCES public.social_media_connections(id,owner_type,owner_id) ON DELETE RESTRICT
);

INSERT INTO public.telegram_event_social_settings(language,platform)
SELECT l,p FROM unnest(ARRAY['km','en','zh','ja','ko']) AS languages(l)
CROSS JOIN unnest(ARRAY['facebook','instagram','threads']) AS platforms(p)
ON CONFLICT DO NOTHING;

ALTER TABLE public.telegram_event_social_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_event_social_settings FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.telegram_event_social_settings TO service_role;

CREATE OR REPLACE FUNCTION public.telegram_event_social_list_v4()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
SELECT coalesce(jsonb_agg(jsonb_build_object(
  'language',s.language,'platform',s.platform,'connection_id',s.connection_id,'updated_at',s.updated_at,
  'display_name',c.display_name,'external_id',c.external_id,'status',c.status,'token_expires_at',c.token_expires_at,
  'assigned',EXISTS(SELECT 1 FROM public.social_media_bot_assignments b WHERE b.connection_id=s.connection_id AND b.owner_type='admin' AND b.owner_id='shadow' AND b.bot_key='event'),
  'ready',coalesce(c.status='connected' AND c.token_ciphertext IS NOT NULL AND (c.token_expires_at IS NULL OR c.token_expires_at>now()) AND EXISTS(SELECT 1 FROM public.social_media_bot_assignments b WHERE b.connection_id=s.connection_id AND b.owner_type='admin' AND b.owner_id='shadow' AND b.bot_key='event'),false)
) ORDER BY s.language,s.platform),'[]'::jsonb)
FROM public.telegram_event_social_settings s
LEFT JOIN public.social_media_connections c ON c.id=s.connection_id AND c.owner_type=s.owner_type AND c.owner_id=s.owner_id AND c.platform=s.platform;
$$;

CREATE OR REPLACE FUNCTION public.telegram_event_social_save_v4(p_language text,p_platform text,p_connection uuid,p_expected_updated_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  prior public.telegram_event_social_settings%ROWTYPE;
  account public.social_media_connections%ROWTYPE;
  assignment jsonb;
  item jsonb;
BEGIN
  IF p_language IS NULL OR p_language NOT IN ('km','en','zh','ja','ko') OR p_platform IS NULL OR p_platform NOT IN ('facebook','instagram','threads') OR p_expected_updated_at IS NULL THEN
    RETURN jsonb_build_object('state','invalid');
  END IF;
  IF p_connection IS NOT NULL THEN
    SELECT * INTO account FROM public.social_media_connections WHERE id=p_connection AND owner_type='admin' AND owner_id='shadow' AND platform=p_platform FOR UPDATE;
    IF NOT FOUND OR account.status<>'connected' OR account.token_ciphertext IS NULL OR (account.token_expires_at IS NOT NULL AND account.token_expires_at<=clock_timestamp()) THEN
      RETURN jsonb_build_object('state','account_unavailable');
    END IF;
  END IF;
  SELECT * INTO prior FROM public.telegram_event_social_settings WHERE language=p_language AND platform=p_platform FOR UPDATE;
  IF NOT FOUND OR prior.updated_at IS DISTINCT FROM p_expected_updated_at THEN RETURN jsonb_build_object('state','conflict'); END IF;
  IF p_connection IS NOT NULL THEN
    assignment:=public.social_oauth_assign_bot_v4(p_connection,'event',true);
    IF assignment->>'state' IS DISTINCT FROM 'assigned' THEN RAISE EXCEPTION 'EVENT_SOCIAL_ASSIGNMENT_FAILED'; END IF;
  END IF;
  IF prior.connection_id IS DISTINCT FROM p_connection THEN
    UPDATE public.telegram_event_social_settings SET connection_id=p_connection,updated_at=greatest(clock_timestamp(),prior.updated_at+interval '1 microsecond') WHERE language=p_language AND platform=p_platform;
  END IF;
  SELECT value INTO item FROM jsonb_array_elements(public.telegram_event_social_list_v4()) WHERE value->>'language'=p_language AND value->>'platform'=p_platform;
  RETURN jsonb_build_object('state','saved','item',item);
END;
$$;

REVOKE ALL ON FUNCTION public.telegram_event_social_list_v4(),public.telegram_event_social_save_v4(text,text,uuid,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_event_social_list_v4(),public.telegram_event_social_save_v4(text,text,uuid,timestamptz) TO service_role;

COMMIT;
