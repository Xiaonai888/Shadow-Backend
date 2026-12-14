-- READ ONLY: collect the actual database schema before proposing any DDL.
-- No extension creation, index creation, function replacement or table scans.
WITH inspected_relations AS (
  SELECT c.oid, n.nspname, c.relname, c.relkind, c.reltuples
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN ('stories', 'shadow_reader_visible_stories_v1')
), report AS (
  SELECT '01_extension' AS section, 'pg_trgm' AS object_name,
    jsonb_build_object('installed', EXISTS (SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_trgm'),
      'installed_schema', (SELECT n.nspname FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm'),
      'available', EXISTS (SELECT 1 FROM pg_catalog.pg_available_extensions WHERE name = 'pg_trgm')) AS details
  UNION ALL
  SELECT '02_relation', r.relname,
    jsonb_build_object('kind', r.relkind, 'estimated_rows', r.reltuples,
      'definition', CASE WHEN r.relkind IN ('v', 'm') THEN pg_catalog.pg_get_viewdef(r.oid, true) ELSE NULL END)
  FROM inspected_relations r
  UNION ALL
  SELECT '03_column', r.relname || '.' || a.attname,
    jsonb_build_object('type', pg_catalog.format_type(a.atttypid, a.atttypmod), 'not_null', a.attnotnull)
  FROM inspected_relations r
  JOIN pg_catalog.pg_attribute a ON a.attrelid = r.oid
  WHERE a.attnum > 0 AND NOT a.attisdropped
    AND a.attname IN ('id','title','description','main_genre','tags','status','deleted_at','is_shadow_exclusive','is_adult','story_language','story_type','updated_at','total_views')
  UNION ALL
  SELECT '04_index', ic.relname,
    jsonb_build_object('table', r.relname, 'valid', i.indisvalid, 'ready', i.indisready,
      'definition', pg_catalog.pg_get_indexdef(i.indexrelid))
  FROM inspected_relations r
  JOIN pg_catalog.pg_index i ON i.indrelid = r.oid
  JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
  UNION ALL
  SELECT '05_rpc', p.proname,
    jsonb_build_object('arguments', pg_catalog.pg_get_function_identity_arguments(p.oid),
      'body_hash', md5(btrim(p.prosrc, E' \n\r\t')),
      'service_role_allowed', has_function_privilege('service_role', p.oid, 'EXECUTE'))
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN ('get_genre_quick_story_ids_v1','get_genre_quick_story_ids_search_v2')
)
SELECT section, object_name, details FROM report ORDER BY section, object_name;
