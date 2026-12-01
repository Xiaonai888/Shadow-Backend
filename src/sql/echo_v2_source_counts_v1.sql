BEGIN;

CREATE OR REPLACE FUNCTION public.shadow_echo_v2_source_counts_v1(p_sources jsonb)
RETURNS TABLE(source_type text, source_id text, share_count bigint)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog
AS $fn$
BEGIN
  IF jsonb_typeof(p_sources) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid echo sources';
  END IF;
  IF jsonb_array_length(p_sources) > 200 THEN
    RAISE EXCEPTION 'Maximum 200 echo sources';
  END IF;

  RETURN QUERY
  WITH wanted AS (
    SELECT DISTINCT x.source_type, x.source_id
    FROM jsonb_populate_recordset(NULL::public.social_echoes_v2, p_sources) x
    WHERE x.source_type IS NOT NULL AND x.source_id IS NOT NULL
  )
  SELECT e.source_type::text, e.source_id::text,
    sum(greatest(1, coalesce(e.share_count, 1)))::bigint
  FROM wanted w
  JOIN public.social_echoes_v2 e
    ON e.source_type = w.source_type AND e.source_id = w.source_id
  GROUP BY e.source_type, e.source_id;
END;
$fn$;

REVOKE ALL ON FUNCTION public.shadow_echo_v2_source_counts_v1(jsonb)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shadow_echo_v2_source_counts_v1(jsonb)
TO service_role;

COMMIT;
