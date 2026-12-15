-- READ ONLY. Run in Supabase SQL Editor. Export the full result as CSV.
-- One JSON row per table avoids the previous 100-column-row limit.
-- No user records, credentials, INSERT, UPDATE, DELETE or DDL.
WITH target AS (
  SELECT c.oid, n.nspname AS schema_name, c.relname AS table_name, c.relrowsecurity
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m')
    AND (c.relname IN ('reader_mails','user_wallets','users')
      OR c.relname ILIKE '%voucher%' OR c.relname ILIKE '%referral%'
      OR c.relname ILIKE '%wallet%' OR c.relname ILIKE '%reader_mail%')
)
SELECT t.table_name,
       t.relrowsecurity AS rls_enabled,
       COALESCE((SELECT jsonb_agg(jsonb_build_object(
         'column', a.attname, 'type', pg_catalog.format_type(a.atttypid,a.atttypmod),
         'not_null', a.attnotnull, 'default', pg_catalog.pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
         FROM pg_catalog.pg_attribute a LEFT JOIN pg_catalog.pg_attrdef d
           ON d.adrelid=a.attrelid AND d.adnum=a.attnum
         WHERE a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped), '[]'::jsonb) AS columns,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('name',k.conname,'definition',pg_catalog.pg_get_constraintdef(k.oid)))
         FROM pg_catalog.pg_constraint k WHERE k.conrelid=t.oid), '[]'::jsonb) AS constraints,
       COALESCE((SELECT jsonb_agg(pg_catalog.pg_get_indexdef(i.indexrelid))
         FROM pg_catalog.pg_index i WHERE i.indrelid=t.oid), '[]'::jsonb) AS indexes,
       COALESCE((SELECT jsonb_agg(pg_catalog.pg_get_triggerdef(g.oid))
         FROM pg_catalog.pg_trigger g WHERE g.tgrelid=t.oid AND NOT g.tgisinternal), '[]'::jsonb) AS triggers
FROM target t
ORDER BY t.table_name;
