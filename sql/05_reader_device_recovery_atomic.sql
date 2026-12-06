-- Phase 6A: recovery database foundation, NOT a public login endpoint.
-- Install only after 04 confirms the prerequisite policy and OTP schema.
-- The new RPC will be called by the trusted backend only after password,
-- Email OTP and any configured PIN have been verified. No rows deleted.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
DECLARE
  v_base regprocedure := to_regprocedure('public.reader_register_device_session_v2(uuid,text,text,text,text,text,text,uuid)');
  v_definition text;
BEGIN
  IF v_base IS NULL THEN RAISE EXCEPTION 'READER_PHASE1_RPC_REQUIRED'; END IF;
  v_definition := pg_get_functiondef(v_base);
  IF position('pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0))' IN v_definition) = 0
     OR position('count(distinct s.device_id)' IN lower(v_definition)) = 0
     OR position('30 days' IN v_definition) = 0
     OR position('60 days' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'READER_PHASE1_POLICY_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid=to_regclass('public.reader_sessions')
    AND t.tgname='reader_session_cap_expiry_v1' AND t.tgenabled IN ('O','A') AND NOT t.tgisinternal) THEN
    RAISE EXCEPTION 'READER_PHASE1_EXPIRY_TRIGGER_REQUIRED';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY['id','user_id','purpose','device_key_hash','email_code_hash','email_verified_at','email_code_expires_at','expires_at','consumed_at']) AS r(name)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema='public'
      AND c.table_name='reader_security_challenges' AND c.column_name=r.name)
  ) THEN RAISE EXCEPTION 'READER_OTP_SCHEMA_REQUIRED'; END IF;
  IF NOT has_function_privilege('service_role', v_base, 'EXECUTE') THEN
    RAISE EXCEPTION 'READER_BASE_RPC_SERVICE_PERMISSION_REQUIRED';
  END IF;
END;
$guard$;

-- Mark explicitly requested recoveries and enforce one successful use per OTP.
-- Existing login challenges default to false and cannot authorize recovery.
ALTER TABLE public.reader_security_challenges
  ADD COLUMN IF NOT EXISTS device_recovery_requested boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS device_recovery_used_at timestamptz;

CREATE OR REPLACE FUNCTION public.reader_recover_device_session_v1(
  p_user_id uuid, p_challenge_id uuid, p_target_device_id uuid,
  p_device_key_hash text, p_device_label text, p_browser_name text,
  p_os_name text, p_last_ip text, p_last_user_agent text, p_jwt_id uuid
)
RETURNS TABLE(device_id uuid, session_id uuid, jwt_id uuid,
  expires_at timestamptz, revoked_device_id uuid)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_now timestamptz;
  v_challenge_id uuid;
  v_active_count integer;
  v_same_device_active boolean;
  v_revoked_device_id uuid := NULL;
  v_session record;
BEGIN
  IF p_user_id IS NULL OR p_challenge_id IS NULL OR p_jwt_id IS NULL
     OR p_device_key_hash IS NULL OR p_device_key_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'READER_RECOVERY_INVALID_REQUEST';
  END IF;

  -- Same lock as the existing registration RPC. Ordinary and recovery logins serialize.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  v_now := clock_timestamp();

  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=p_user_id AND u.is_active IS TRUE) THEN
    RAISE EXCEPTION 'READER_RECOVERY_ACCOUNT_UNAVAILABLE';
  END IF;

  -- A backend-verified, explicit recovery challenge, bound to this account AND incoming key.
  -- Normal login OTPs, PIN-only challenges, expired proofs and reused proofs are rejected.
  SELECT c.id INTO v_challenge_id
  FROM public.reader_security_challenges c
  WHERE c.id=p_challenge_id AND c.user_id=p_user_id AND c.purpose='login'
    AND c.device_recovery_requested IS TRUE AND c.device_recovery_used_at IS NULL
    AND c.device_key_hash=p_device_key_hash AND c.email_code_hash IS NOT NULL
    AND c.consumed_at IS NOT NULL AND c.email_verified_at IS NOT NULL
    AND c.email_verified_at <= v_now AND c.email_verified_at > v_now - interval '5 minutes'
    AND c.email_verified_at <= c.email_code_expires_at AND c.email_verified_at <= c.expires_at
    AND c.expires_at > v_now
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'READER_RECOVERY_PROOF_INVALID'; END IF;

  SELECT count(DISTINCT s.device_id) INTO v_active_count
  FROM public.reader_sessions s
  WHERE s.user_id=p_user_id AND s.revoked_at IS NULL AND s.expires_at > v_now
    AND s.last_seen_at > v_now - interval '30 days'
    AND s.created_at > v_now - interval '60 days';

  SELECT EXISTS (
    SELECT 1 FROM public.reader_sessions s JOIN public.reader_devices d
      ON d.id=s.device_id AND d.user_id=s.user_id
    WHERE s.user_id=p_user_id AND d.device_key_hash=p_device_key_hash
      AND s.revoked_at IS NULL AND s.expires_at > v_now
      AND s.last_seen_at > v_now - interval '30 days'
      AND s.created_at > v_now - interval '60 days'
  ) INTO v_same_device_active;

  IF v_active_count > 5 THEN
    RAISE EXCEPTION 'READER_RECOVERY_OVER_LIMIT_REVIEW_REQUIRED';
  END IF;

  -- Do not revoke anything if the incoming key is already active or a slot opened.
  IF v_active_count = 5 AND NOT v_same_device_active THEN
    IF p_target_device_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.reader_devices d WHERE d.id=p_target_device_id AND d.user_id=p_user_id
        AND d.device_key_hash <> p_device_key_hash
    ) THEN RAISE EXCEPTION 'READER_RECOVERY_TARGET_INVALID'; END IF;

    -- Reject stale selections. Never revoke a device of another account.
    PERFORM 1 FROM public.reader_sessions s
    WHERE s.user_id=p_user_id AND s.device_id=p_target_device_id
      AND s.revoked_at IS NULL AND s.expires_at > v_now
      AND s.last_seen_at > v_now - interval '30 days'
      AND s.created_at > v_now - interval '60 days'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'READER_RECOVERY_TARGET_STALE'; END IF;

    UPDATE public.reader_sessions s
    SET revoked_at=v_now, revoked_reason='Reader verified device recovery'
    WHERE s.user_id=p_user_id AND s.device_id=p_target_device_id AND s.revoked_at IS NULL;
    v_revoked_device_id := p_target_device_id;
  END IF;

  -- Reuse the original limit/identity/expiry logic. A failure rolls back the revoke.
  SELECT r.* INTO STRICT v_session FROM public.reader_register_device_session_v2(
    p_user_id, p_device_key_hash, p_device_label, p_browser_name, p_os_name,
    p_last_ip, p_last_user_agent, p_jwt_id
  ) r;

  UPDATE public.reader_security_challenges c
  SET device_recovery_used_at=clock_timestamp()
  WHERE c.id=v_challenge_id AND c.user_id=p_user_id AND c.device_recovery_used_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'READER_RECOVERY_PROOF_ALREADY_USED'; END IF;

  RETURN QUERY SELECT v_session.device_id, v_session.session_id,
    v_session.jwt_id, v_session.expires_at, v_revoked_device_id;
END;
$fn$;
REVOKE ALL ON FUNCTION public.reader_recover_device_session_v1(uuid,uuid,uuid,text,text,text,text,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reader_recover_device_session_v1(uuid,uuid,uuid,text,text,text,text,text,text,uuid) TO service_role;
COMMIT;
