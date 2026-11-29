BEGIN;

CREATE TABLE IF NOT EXISTS public.telegram_event_social_targets (
  language text NOT NULL,
  platform text NOT NULL,
  connection_id uuid NOT NULL,
  owner_type text NOT NULL DEFAULT 'admin' CHECK (owner_type='admin'),
  owner_id text NOT NULL DEFAULT 'shadow' CHECK (owner_id='shadow'),
  PRIMARY KEY(language,platform,connection_id),
  FOREIGN KEY(language,platform) REFERENCES public.telegram_event_social_settings(language,platform) ON DELETE RESTRICT,
  FOREIGN KEY(connection_id,owner_type,owner_id) REFERENCES public.social_media_connections(id,owner_type,owner_id) ON DELETE RESTRICT
);
ALTER TABLE public.telegram_event_social_targets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_event_social_targets FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,DELETE ON public.telegram_event_social_targets TO service_role;
CREATE INDEX IF NOT EXISTS telegram_event_social_targets_connection_v5_idx ON public.telegram_event_social_targets(connection_id);

INSERT INTO public.telegram_event_social_targets(language,platform,connection_id)
SELECT s.language,s.platform,s.connection_id FROM public.telegram_event_social_settings s
JOIN public.social_media_connections c ON c.id=s.connection_id AND c.owner_type='admin' AND c.owner_id='shadow' AND c.platform=s.platform
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.telegram_event_social_list_v5()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
SELECT coalesce(jsonb_agg(jsonb_build_object('language',s.language,'platform',s.platform,'updated_at',s.updated_at,'targets',coalesce(t.items,'[]'::jsonb)) ORDER BY s.language,s.platform),'[]'::jsonb)
FROM public.telegram_event_social_settings s
LEFT JOIN LATERAL (
  SELECT jsonb_agg(jsonb_build_object('connection_id',c.id,'display_name',c.display_name,'external_id',c.external_id,'status',c.status,'token_expires_at',c.token_expires_at,'assigned',b.connection_id IS NOT NULL,'ready',c.status='connected' AND c.token_ciphertext IS NOT NULL AND (c.token_expires_at IS NULL OR c.token_expires_at>now()) AND b.connection_id IS NOT NULL) ORDER BY lower(c.display_name),c.id) AS items
  FROM public.telegram_event_social_targets m
  JOIN public.social_media_connections c ON c.id=m.connection_id AND c.owner_type=m.owner_type AND c.owner_id=m.owner_id AND c.platform=m.platform
  LEFT JOIN public.social_media_bot_assignments b ON b.connection_id=c.id AND b.bot_key='event' AND b.owner_type='admin' AND b.owner_id='shadow'
  WHERE m.language=s.language AND m.platform=s.platform
) t ON true;
$$;

CREATE OR REPLACE FUNCTION public.telegram_event_social_save_v5(p_language text,p_platform text,p_connections uuid[],p_expected_updated_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  prior public.telegram_event_social_settings%ROWTYPE;
  account public.social_media_connections%ROWTYPE;
  checked integer:=0;
  target uuid;
  assignment jsonb;
  item jsonb;
BEGIN
  IF p_language IS NULL OR p_language NOT IN ('km','en','zh','ja','ko') OR p_platform IS NULL OR p_platform NOT IN ('facebook','instagram','threads') OR p_expected_updated_at IS NULL OR p_connections IS NULL OR cardinality(p_connections)>20 OR array_position(p_connections,NULL) IS NOT NULL OR (SELECT count(DISTINCT x) FROM unnest(p_connections) x)<>cardinality(p_connections) THEN
    RETURN jsonb_build_object('state','invalid');
  END IF;
  FOR account IN SELECT * FROM public.social_media_connections WHERE id=ANY(p_connections) AND owner_type='admin' AND owner_id='shadow' AND platform=p_platform ORDER BY id FOR UPDATE LOOP
    IF account.status<>'connected' OR account.token_ciphertext IS NULL OR (account.token_expires_at IS NOT NULL AND account.token_expires_at<=clock_timestamp()) THEN RETURN jsonb_build_object('state','account_unavailable'); END IF;
    checked:=checked+1;
  END LOOP;
  IF checked<>cardinality(p_connections) THEN RETURN jsonb_build_object('state','account_unavailable'); END IF;
  SELECT * INTO prior FROM public.telegram_event_social_settings WHERE language=p_language AND platform=p_platform FOR UPDATE;
  IF NOT FOUND OR prior.updated_at IS DISTINCT FROM p_expected_updated_at THEN RETURN jsonb_build_object('state','conflict'); END IF;
  FOREACH target IN ARRAY p_connections LOOP
    assignment:=public.social_oauth_assign_bot_v4(target,'event',true);
    IF assignment->>'state' IS DISTINCT FROM 'assigned' THEN RAISE EXCEPTION 'EVENT_SOCIAL_ASSIGNMENT_FAILED'; END IF;
  END LOOP;
  DELETE FROM public.telegram_event_social_targets WHERE language=p_language AND platform=p_platform AND NOT (connection_id=ANY(p_connections));
  INSERT INTO public.telegram_event_social_targets(language,platform,connection_id)
  SELECT p_language,p_platform,x FROM unnest(p_connections) x ON CONFLICT DO NOTHING;
  UPDATE public.telegram_event_social_settings SET connection_id=NULL,updated_at=greatest(clock_timestamp(),prior.updated_at+interval '1 microsecond') WHERE language=p_language AND platform=p_platform;
  SELECT value INTO item FROM jsonb_array_elements(public.telegram_event_social_list_v5()) WHERE value->>'language'=p_language AND value->>'platform'=p_platform;
  RETURN jsonb_build_object('state','saved','item',item);
END;
$$;

REVOKE ALL ON FUNCTION public.telegram_event_social_list_v5(),public.telegram_event_social_save_v5(text,text,uuid[],timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_event_social_list_v5(),public.telegram_event_social_save_v5(text,text,uuid[],timestamptz) TO service_role;
COMMIT;
