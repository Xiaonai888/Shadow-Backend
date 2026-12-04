-- Apply only after Batch 02. No rows or stored media are deleted by this migration.
BEGIN;
CREATE INDEX shadow_aap_media_reference_idx ON public.shadow_admin_auto_posts USING gin (media jsonb_path_ops);
CREATE INDEX shadow_aap_history_global_idx ON public.shadow_admin_auto_post_history (created_at DESC,id DESC);

-- The finalized key is immutable and contains the server-generated UTC millisecond timestamp.
-- Keep one day of margin between the latest permitted attachment and cleanup eligibility.
CREATE FUNCTION public.shadow_aap_media_attach_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE k text; stamp timestamptz;
BEGIN
 FOR k IN SELECT DISTINCT v->>'key' FROM jsonb_array_elements(NEW.media) AS a(v) ORDER BY 1 LOOP
  IF k IS NULL OR k !~ ('^admin-auto-post/'||NEW.actor_id::text||'/'||NEW.request_id::text||'/[0-9]{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$') THEN
   RAISE EXCEPTION 'AAP_INVALID_MEDIA';
  END IF;
  IF TG_OP='UPDATE' THEN
   IF OLD.media @> jsonb_build_array(jsonb_build_object('key',k)) THEN CONTINUE; END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('shadow-aap-media:'||k,0));
  stamp:=to_timestamp(split_part(split_part(k,'/',4),'-',1)::double precision/1000.0);
  IF stamp < clock_timestamp()-interval '24 hours' OR stamp > clock_timestamp()+interval '5 minutes' THEN
   RAISE EXCEPTION 'AAP_INVALID_MEDIA';
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER shadow_aap_media_attach_guard_v1 BEFORE INSERT OR UPDATE OF media ON public.shadow_admin_auto_posts
 FOR EACH ROW EXECUTE FUNCTION public.shadow_aap_media_attach_guard_v1();

-- Read/reference check under the same transaction lock used by the insert trigger.
-- A key over 48h old cannot be attached to any new post after this check commits.
-- All existing posts, even drafts, cancelled and failed posts, protect their media.
CREATE FUNCTION public.shadow_aap_unreferenced_media_v1(p_keys text[]) RETURNS text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE k text; stamp timestamptz; eligible text[]:=ARRAY[]::text[];
BEGIN
 IF p_keys IS NULL OR cardinality(p_keys)>30 THEN RAISE EXCEPTION 'AAP_INVALID_MEDIA'; END IF;
 FOR k IN SELECT DISTINCT x FROM unnest(p_keys) AS u(x) ORDER BY 1 LOOP
  IF k IS NULL OR k !~ '^admin-auto-post/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9]{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' THEN RAISE EXCEPTION 'AAP_INVALID_MEDIA'; END IF;
  stamp:=to_timestamp(split_part(split_part(k,'/',4),'-',1)::double precision/1000.0);
  IF stamp > clock_timestamp()-interval '48 hours' THEN CONTINUE; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('shadow-aap-media:'||k,0));
  IF NOT EXISTS(SELECT 1 FROM public.shadow_admin_auto_posts WHERE media @> jsonb_build_array(jsonb_build_object('key',k))) THEN
   eligible:=array_append(eligible,k);
  END IF;
 END LOOP;
 RETURN eligible;
END $$;
REVOKE ALL ON FUNCTION public.shadow_aap_media_attach_guard_v1(),public.shadow_aap_unreferenced_media_v1(text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_aap_unreferenced_media_v1(text[]) TO service_role;
COMMIT;
