-- Shadow | PDF Purchase Protection | Stage 01 audit
-- Read-only catalog query. Run after 01 and export the results as CSV.
-- No purchase rows, buyer identities, PDF URLs, secrets or storage keys are selected.
WITH relevant AS (
  SELECT c.oid, n.nspname, c.relname
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname IN (
    'author_store_products', 'author_store_reader_downloads',
    'author_store_orders', 'author_store_order_items', 'r2_assets'
  ) AND c.relkind IN ('r','p','v','m')
), report AS (
  SELECT '01_COLUMN'::text AS section,
    c.table_name || '.' || c.column_name AS object_name,
    jsonb_build_object('type', c.udt_name, 'nullable', c.is_nullable) AS detail
  FROM information_schema.columns c JOIN relevant r ON r.relname=c.table_name AND r.nspname=c.table_schema
  UNION ALL
  SELECT '02_CONSTRAINT', con.conname,
    jsonb_build_object('table', con.conrelid::regclass::text,
      'references', CASE WHEN con.confrelid <> 0 THEN con.confrelid::regclass::text END,
      'definition', pg_get_constraintdef(con.oid), 'validated', con.convalidated)
  FROM pg_constraint con
  WHERE con.conrelid IN (SELECT oid FROM relevant) OR con.confrelid IN (SELECT oid FROM relevant)
  UNION ALL
  SELECT '03_INDEX', i.relname,
    jsonb_build_object('table', x.indrelid::regclass::text,
      'definition', pg_get_indexdef(x.indexrelid), 'valid', x.indisvalid)
  FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid
  WHERE x.indrelid IN (SELECT oid FROM relevant)
  UNION ALL
  SELECT '04_TRIGGER', t.tgname,
    jsonb_build_object('table', t.tgrelid::regclass::text,
      'function', t.tgfoid::regprocedure::text, 'enabled', t.tgenabled,
      'definition', pg_get_triggerdef(t.oid))
  FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid IN (SELECT oid FROM relevant)
  UNION ALL
  SELECT '05_POLICY', p.policyname,
    jsonb_build_object('table', p.tablename, 'roles', p.roles, 'command', p.cmd,
      'using', p.qual, 'with_check', p.with_check)
  FROM pg_policies p JOIN relevant r ON r.relname=p.tablename AND r.nspname=p.schemaname
  UNION ALL
  SELECT '06_FUNCTION', p.oid::regprocedure::text,
    jsonb_build_object('security_definer', p.prosecdef)
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND (p.proname ILIKE '%author_store%' OR p.proname ILIKE '%pdf%' OR p.proname ILIKE '%cleanup%')
)
SELECT section, object_name, detail FROM report ORDER BY section, object_name;
