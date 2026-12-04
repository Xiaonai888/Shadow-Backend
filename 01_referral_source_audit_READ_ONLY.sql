-- Shadow Referral V1 | Batch 01 | Run first in Supabase SQL Editor.
-- Catalog metadata only: no user rows, payment records, secrets or writes.
WITH candidates AS (
  SELECT n.nspname AS schema_name, c.relname AS object_name, c.oid, c.relrowsecurity
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('public','auth') AND c.relkind IN ('r','p','v','m')
    AND (c.relname ~* '(wallet|diamond|coin|voucher|unlock|episode|earning|income|payout|withdraw|refund|payment|profile|reader|author|referral|transaction|ledger|setting|notification)' OR c.relname IN ('users','stories'))
), result AS (
  SELECT 'COLUMN'::text AS check_type, c.schema_name || '.' || c.object_name AS object_name,
         a.attname AS detail_name,
         pg_catalog.format_type(a.atttypid,a.atttypmod) || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END AS detail
  FROM candidates c JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid
  WHERE a.attnum > 0 AND NOT a.attisdropped
    AND (c.schema_name='public' OR a.attname IN ('id','created_at','email_confirmed_at','phone_confirmed_at','deleted_at'))
  UNION ALL
  SELECT 'TABLE_SECURITY', c.schema_name || '.' || c.object_name, 'row_level_security', c.relrowsecurity::text FROM candidates c
  UNION ALL
  SELECT 'CONSTRAINT', c.schema_name || '.' || c.object_name, con.conname, pg_catalog.pg_get_constraintdef(con.oid)
  FROM candidates c JOIN pg_catalog.pg_constraint con ON con.conrelid=c.oid
  WHERE con.contype IN ('p','u','f') AND c.schema_name='public'
  UNION ALL
  SELECT 'FUNCTION', n.nspname || '.' || p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid),
         pg_catalog.pg_get_function_result(p.oid) || ' | security_definer=' || p.prosecdef::text
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.prokind='f'
    AND p.proname ~* '(wallet|diamond|coin|voucher|unlock|episode|earning|income|payout|withdraw|refund|payment|referral|ledger|share|commission)'
  UNION ALL
  SELECT 'TRIGGER', c.schema_name || '.' || c.object_name, t.tgname, pg_catalog.pg_get_triggerdef(t.oid)
  FROM candidates c JOIN pg_catalog.pg_trigger t ON t.tgrelid=c.oid
  WHERE NOT t.tgisinternal AND c.schema_name='public'
)
SELECT check_type,object_name,detail_name,detail FROM result
ORDER BY check_type,object_name,detail_name;
