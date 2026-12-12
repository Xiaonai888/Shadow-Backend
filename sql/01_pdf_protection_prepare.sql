-- Shadow | PDF Purchase Protection | Stage 01
-- Run in Supabase SQL Editor. Additive preparation only.
-- Does not retire any existing product, change an order, or delete an R2 file.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $preflight$
DECLARE
  field_name text;
BEGIN
  IF to_regclass('public.author_store_products') IS NULL
     OR to_regclass('public.author_store_reader_downloads') IS NULL
     OR to_regclass('public.author_store_orders') IS NULL THEN
    RAISE EXCEPTION 'PDF_PROTECTION_SCHEMA_MISSING: required author store tables are missing';
  END IF;

  FOREACH field_name IN ARRAY ARRAY['id','author_page_id','user_id'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema = 'public' AND c.table_name = 'author_store_products'
        AND c.column_name = field_name AND c.udt_name = 'uuid'
    ) THEN
      RAISE EXCEPTION 'PDF_PROTECTION_SCHEMA_MISMATCH: author_store_products.% must be uuid', field_name;
    END IF;
  END LOOP;

  FOREACH field_name IN ARRAY ARRAY['product_type','status','updated_at','pdf_storage_key','pdf_is_private','access_rule'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema = 'public' AND c.table_name = 'author_store_products'
        AND c.column_name = field_name
    ) THEN
      RAISE EXCEPTION 'PDF_PROTECTION_SCHEMA_MISMATCH: author_store_products.% is missing', field_name;
    END IF;
  END LOOP;
END;
$preflight$;

ALTER TABLE public.author_store_products
  ADD COLUMN IF NOT EXISTS pdf_removed_at timestamptz,
  ADD COLUMN IF NOT EXISTS protection_expires_at timestamptz;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.author_store_products'::regclass
      AND conname = 'author_store_pdf_protection_state_v1_check'
  ) THEN
    ALTER TABLE public.author_store_products
      ADD CONSTRAINT author_store_pdf_protection_state_v1_check CHECK (
        (pdf_removed_at IS NULL AND protection_expires_at IS NULL)
        OR (
          pdf_removed_at IS NOT NULL
          AND protection_expires_at IS NOT NULL
          AND product_type IS NOT DISTINCT FROM 'pdf'
          AND status IS NOT DISTINCT FROM 'hidden'
          AND protection_expires_at = pdf_removed_at + interval '2160 hours'
        )
      ) NOT VALID;
  END IF;
END;
$constraint$;

ALTER TABLE public.author_store_products
  VALIDATE CONSTRAINT author_store_pdf_protection_state_v1_check;

-- Only retired PDFs enter this index. No per-buyer fan-out.
CREATE INDEX IF NOT EXISTS author_store_pdf_protection_due_v1_idx
  ON public.author_store_products (protection_expires_at, id)
  WHERE pdf_removed_at IS NOT NULL;

-- Called by the future authenticated Backend deletion handler, never by Web.
-- Row lock serializes retirement of the same PDF. Repeated calls preserve the original deadline.
-- This function is deliberately NOT wired into the existing deletion route yet.
CREATE OR REPLACE FUNCTION public.retire_author_store_pdf_v1(
  p_product_id uuid,
  p_author_page_id uuid,
  p_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  target public.author_store_products%ROWTYPE;
  retired_at timestamptz;
BEGIN
  SELECT p.* INTO target
  FROM public.author_store_products p
  WHERE p.id = p_product_id
    AND p.author_page_id = p_author_page_id
    AND p.user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'PDF_NOT_FOUND');
  END IF;
  IF target.product_type IS DISTINCT FROM 'pdf' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_PDF');
  END IF;
  IF target.pdf_removed_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'ok', true, 'already_removed', true, 'product_id', target.id,
      'pdf_removed_at', target.pdf_removed_at,
      'protection_expires_at', target.protection_expires_at
    );
  END IF;

  retired_at := clock_timestamp();
  UPDATE public.author_store_products p
  SET status = 'hidden',
      pdf_removed_at = retired_at,
      protection_expires_at = retired_at + interval '2160 hours',
      updated_at = retired_at
  WHERE p.id = target.id
  RETURNING p.* INTO target;

  RETURN jsonb_build_object(
    'ok', true, 'already_removed', false, 'product_id', target.id,
    'pdf_removed_at', target.pdf_removed_at,
    'protection_expires_at', target.protection_expires_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.retire_author_store_pdf_v1(uuid,uuid,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retire_author_store_pdf_v1(uuid,uuid,uuid)
  TO service_role;

COMMENT ON COLUMN public.author_store_products.pdf_removed_at IS
  'Permanent marketplace removal timestamp for a PDF; NULL means not retired.';
COMMENT ON COLUMN public.author_store_products.protection_expires_at IS
  'Absolute reader-access deadline, 90 days after removal; no buyer scan.';

COMMIT;

-- Read-only installation result; does not invoke the retirement function.
SELECT
  'PDF_PROTECTION_STAGE_01_READY' AS result,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
    AND table_name='author_store_products' AND column_name='pdf_removed_at') AS removal_column,
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public'
    AND table_name='author_store_products' AND column_name='protection_expires_at') AS expiry_column,
  to_regclass('public.author_store_pdf_protection_due_v1_idx') IS NOT NULL AS expiry_index,
  to_regprocedure('public.retire_author_store_pdf_v1(uuid,uuid,uuid)') IS NOT NULL AS retirement_rpc,
  has_function_privilege('service_role', 'public.retire_author_store_pdf_v1(uuid,uuid,uuid)', 'EXECUTE') AS backend_can_execute,
  NOT has_function_privilege('anon', 'public.retire_author_store_pdf_v1(uuid,uuid,uuid)', 'EXECUTE') AS anonymous_blocked,
  NOT has_function_privilege('authenticated', 'public.retire_author_store_pdf_v1(uuid,uuid,uuid)', 'EXECUTE') AS direct_reader_blocked;
