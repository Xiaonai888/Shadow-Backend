-- Batch 63: one PostgREST call, two ORIGINAL rate-limit evaluations.
-- IMPORTANT: validate against the installed evaluate_spam_guard signature in
-- Supabase SQL Editor before enabling SHADOW_SPAM_GUARD_DUAL_RPC_ENABLED.
-- This function does NOT replace or alter the existing guard function.
BEGIN;
CREATE OR REPLACE FUNCTION public.evaluate_spam_guard_dual_v1(
  p_guard_key text,
  p_scope text,
  p_ip_address text,
  p_visitor_id text,
  p_endpoint text,
  p_method text,
  p_threshold integer,
  p_window_seconds integer,
  p_ip_fallback_multiplier integer
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $body$
DECLARE
  v_primary jsonb;
  v_fallback jsonb;
  v_scope text := p_scope;
  v_guard_key text := p_guard_key;
  v_identity_type text := 'visitor';
BEGIN
  -- Only the trusted server is allowed to invoke the wrapper. Deny invalid
  -- requests rather than silently omitting either safety evaluation.
  IF p_guard_key IS NULL OR p_guard_key !~ '^visitor:[A-Za-z0-9._:-]{6,200}$'
     OR p_visitor_id IS NULL OR p_guard_key <> 'visitor:' || p_visitor_id
     OR p_ip_address IS NULL OR length(p_ip_address) NOT BETWEEN 3 AND 80
     OR p_scope IS NULL OR length(p_scope) NOT BETWEEN 1 AND 80
     OR p_scope IN ('account_access', 'payment_actions')
     OR p_endpoint IS NULL OR length(p_endpoint) > 500
     OR p_method IS NULL OR p_method !~ '^[A-Z]{1,20}$'
     OR p_threshold IS NULL OR p_threshold NOT BETWEEN 1 AND 1000000
     OR p_window_seconds IS NULL OR p_window_seconds NOT BETWEEN 1 AND 86400
     OR p_ip_fallback_multiplier IS NULL OR p_ip_fallback_multiplier NOT BETWEEN 2 AND 20
  THEN
    RAISE EXCEPTION 'INVALID_DUAL_GUARD_ARGUMENTS' USING ERRCODE = '22023';
  END IF;

  -- Call the pre-existing evaluator without relaxing its counters, limits,
  -- side effects, locking, or response semantics.
  SELECT pg_catalog.to_jsonb(g) INTO v_primary
  FROM public.evaluate_spam_guard(
    p_guard_key => p_guard_key,
    p_scope => p_scope,
    p_ip_address => p_ip_address,
    p_visitor_id => p_visitor_id,
    p_account_id => NULL,
    p_endpoint => p_endpoint,
    p_method => p_method,
    p_threshold => p_threshold,
    p_window_seconds => p_window_seconds
  ) AS g LIMIT 1;

  -- PostgreSQL wraps a scalar JSON return in a single field when used in FROM.
  IF pg_catalog.jsonb_typeof(v_primary) = 'object'
     AND NOT (v_primary ? 'allowed')
     AND (v_primary ? 'evaluate_spam_guard' OR v_primary ? 'g') THEN
    v_primary := COALESCE(v_primary -> 'evaluate_spam_guard', v_primary -> 'g');
  END IF;
  IF v_primary IS NULL OR COALESCE(pg_catalog.jsonb_typeof(v_primary -> 'allowed'), '') <> 'boolean' THEN
    RAISE EXCEPTION 'INVALID_PRIMARY_GUARD_RESULT';
  END IF;

  IF (v_primary ->> 'allowed') = 'true' THEN
    SELECT pg_catalog.to_jsonb(g) INTO v_fallback
    FROM public.evaluate_spam_guard(
      p_guard_key => 'ip:' || p_ip_address,
      p_scope => p_scope || '_ip_fallback',
      p_ip_address => p_ip_address,
      p_visitor_id => p_visitor_id,
      p_account_id => NULL,
      p_endpoint => p_endpoint,
      p_method => p_method,
      p_threshold => p_threshold * p_ip_fallback_multiplier,
      p_window_seconds => p_window_seconds
    ) AS g LIMIT 1;

    IF pg_catalog.jsonb_typeof(v_fallback) = 'object'
       AND NOT (v_fallback ? 'allowed')
       AND (v_fallback ? 'evaluate_spam_guard' OR v_fallback ? 'g') THEN
      v_fallback := COALESCE(v_fallback -> 'evaluate_spam_guard', v_fallback -> 'g');
    END IF;
    IF v_fallback IS NULL OR COALESCE(pg_catalog.jsonb_typeof(v_fallback -> 'allowed'), '') <> 'boolean' THEN
      RAISE EXCEPTION 'INVALID_FALLBACK_GUARD_RESULT';
    END IF;
    IF (v_fallback ->> 'allowed') = 'false' THEN
      v_primary := v_fallback;
      v_scope := p_scope || '_ip_fallback';
      v_guard_key := 'ip:' || p_ip_address;
      v_identity_type := 'ip_fallback';
    END IF;
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'result', v_primary,
    'scope', v_scope,
    'guard_key', v_guard_key,
    'identity_type', v_identity_type
  );
END;
$body$;

REVOKE ALL ON FUNCTION public.evaluate_spam_guard_dual_v1(
  text,text,text,text,text,text,integer,integer,integer
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evaluate_spam_guard_dual_v1(
  text,text,text,text,text,text,integer,integer,integer
) TO service_role;
COMMIT;
