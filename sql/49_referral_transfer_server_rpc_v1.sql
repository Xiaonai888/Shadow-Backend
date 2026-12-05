-- Server-only PostgREST boundary. Existing internal functions remain private.
-- Authenticated user identity is resolved in the backend, NOT from HTTP JSON.
-- One RPC = one transaction: debit, credit, receipt and balance read.
-- This migration never enables the referral policy or mounts an API.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_referral_transfer_server_v1(
  p_user uuid, p_request_key uuid, p_diamonds numeric)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_result jsonb;
  v_receipt public.shadow_referral_legacy_credit_receipts_v1%ROWTYPE;
BEGIN
  IF p_user IS NULL OR p_request_key IS NULL OR p_diamonds IS NULL
    OR p_diamonds::text IN ('NaN','Infinity','-Infinity')
    OR p_diamonds<1 OR p_diamonds<>trunc(p_diamonds)
    OR p_diamonds>=100000000000000::numeric THEN
    RAISE EXCEPTION 'REFERRAL_TRANSFER_INVALID';
  END IF;
  PERFORM public.shadow_referral_require_enabled_v1();
  v_result := public.shadow_referral_transfer_atomic_v1(p_user,p_request_key::text,p_diamonds);
  -- Verify the credit receipt even when the atomic routine reports a replay.
  -- A debit without a receipt is not a successful transfer; roll back on error.
  SELECT * INTO v_receipt FROM public.shadow_referral_legacy_credit_receipts_v1
    WHERE user_id=p_user AND credit_kind='transfer' AND source_key=p_request_key::text;
  IF NOT FOUND OR v_receipt.diamonds IS DISTINCT FROM p_diamonds THEN
    RAISE EXCEPTION 'REFERRAL_TRANSFER_RECEIPT_MISMATCH';
  END IF;
  IF v_result->>'ok' IS DISTINCT FROM 'true' OR v_result->>'requestKey' IS DISTINCT FROM p_request_key::text
    OR jsonb_typeof(v_result->'replayed') IS DISTINCT FROM 'boolean'
    OR v_result->>'available_diamonds' IS NULL THEN
    RAISE EXCEPTION 'REFERRAL_INVALID_DATABASE_RESPONSE';
  END IF;
  RETURN jsonb_build_object('ok',true,'requestKey',p_request_key::text,
    'diamonds',p_diamonds::text,'replayed',(v_result->>'replayed')::boolean,
    'available_diamonds',v_result->>'available_diamonds');
END; $$;
REVOKE ALL ON FUNCTION public.shadow_referral_transfer_server_v1(uuid,uuid,numeric) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.shadow_referral_transfer_server_v1(uuid,uuid,numeric) TO service_role;
COMMENT ON FUNCTION public.shadow_referral_transfer_server_v1(uuid,uuid,numeric) IS 'Trusted server-only atomic referral-to-reader transfer; policy must be enabled; never grant to client roles.';
COMMIT;
