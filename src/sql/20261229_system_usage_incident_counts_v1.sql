-- One read-only aggregate per Admin view instead of 5 or 6 count requests.
-- No incident is updated, verified, resolved, or deleted by this function.
BEGIN;

CREATE OR REPLACE FUNCTION public.system_usage_incident_counts_v1(
  p_mode text,
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_day_start timestamptz DEFAULT NULL,
  p_now timestamptz DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
DECLARE
  result jsonb;
BEGIN
  IF p_mode NOT IN ('overview', 'problem_center') OR p_mode IS NULL THEN
    RAISE EXCEPTION 'Invalid incident count mode';
  END IF;
  IF p_mode = 'overview' AND (
    p_from IS NULL OR p_to IS NULL OR p_day_start IS NULL OR p_now IS NULL
    OR p_from >= p_to OR p_day_start > p_now
  ) THEN
    RAISE EXCEPTION 'Invalid incident overview range';
  END IF;
  IF (p_from IS NULL) <> (p_to IS NULL) OR
     (p_from IS NOT NULL AND p_from >= p_to) THEN
    RAISE EXCEPTION 'Invalid incident range';
  END IF;

  IF p_mode = 'overview' THEN
    SELECT jsonb_build_object(
      'total', count(*) FILTER (WHERE status IN ('OPEN','INVESTIGATING','FIX_APPLIED')
        AND last_seen_at >= p_from AND first_seen_at < p_to),
      'critical', count(*) FILTER (WHERE status IN ('OPEN','INVESTIGATING','FIX_APPLIED')
        AND last_seen_at >= p_from AND first_seen_at < p_to AND severity = 'critical'),
      'high', count(*) FILTER (WHERE status IN ('OPEN','INVESTIGATING','FIX_APPLIED')
        AND last_seen_at >= p_from AND first_seen_at < p_to AND severity = 'high'),
      'medium', count(*) FILTER (WHERE status IN ('OPEN','INVESTIGATING','FIX_APPLIED')
        AND last_seen_at >= p_from AND first_seen_at < p_to AND severity = 'medium'),
      'resolved_today', count(*) FILTER (WHERE status IN ('RESOLVED','ARCHIVED')
        AND resolved_at >= p_day_start AND resolved_at <= p_now)
    ) INTO result
    FROM public.system_usage_incidents;
  ELSE
    SELECT jsonb_build_object(
      'new', count(*) FILTER (WHERE p_from IS NULL AND first_seen_at IS NOT NULL
        OR p_from IS NOT NULL AND first_seen_at >= p_from AND first_seen_at < p_to),
      'active', count(*) FILTER (WHERE status IN ('OPEN','INVESTIGATING','FIX_APPLIED')
        AND (p_from IS NULL OR last_seen_at >= p_from AND first_seen_at < p_to)),
      'monitoring', count(*) FILTER (WHERE status = 'FIX_APPLIED'
        AND (p_from IS NULL OR last_seen_at >= p_from AND first_seen_at < p_to)),
      'resolved', count(*) FILTER (WHERE status IN ('RESOLVED','ARCHIVED')
        AND (p_from IS NULL AND resolved_at IS NOT NULL OR
             p_from IS NOT NULL AND resolved_at >= p_from AND resolved_at < p_to)),
      'recovered', count(*) FILTER (WHERE status = 'VERIFIED' AND fix_applied_at IS NULL
        AND (p_from IS NULL AND verified_at IS NOT NULL OR
             p_from IS NOT NULL AND verified_at >= p_from AND verified_at < p_to)),
      'resolved_new', count(*) FILTER (WHERE status IN ('RESOLVED','ARCHIVED')
        AND (p_from IS NULL AND first_seen_at IS NOT NULL AND resolved_at IS NOT NULL OR
             p_from IS NOT NULL AND first_seen_at >= p_from AND first_seen_at < p_to
             AND resolved_at >= p_from AND resolved_at < p_to))
    ) INTO result
    FROM public.system_usage_incidents;
  END IF;
  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.system_usage_incident_counts_v1(
  text,timestamptz,timestamptz,timestamptz,timestamptz
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_usage_incident_counts_v1(
  text,timestamptz,timestamptz,timestamptz,timestamptz
) TO service_role;
COMMIT;
