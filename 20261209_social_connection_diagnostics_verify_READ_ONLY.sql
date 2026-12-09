-- Read-only: run after migration (also safe before migration).
-- Returns a single report; no rows or credentials from the live connections are exposed.
WITH wanted(name) AS (
    VALUES ('social_connection_diagnostic_attempts'), ('social_connection_diagnostic_events')
), relations AS (
    SELECT w.name, c.oid, c.relrowsecurity
    FROM wanted w
    LEFT JOIN pg_namespace n ON n.nspname = 'public'
    LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = w.name AND c.relkind = 'r'
), cleanup AS (
    SELECT to_regprocedure('public.social_connection_diagnostics_cleanup_v1()')::oid AS oid
), checks AS (
    SELECT name || ': exists' AS check_name, oid IS NOT NULL AS passed FROM relations
    UNION ALL SELECT name || ': RLS enabled', coalesce(relrowsecurity, false) FROM relations
    UNION ALL SELECT name || ': service role SELECT/INSERT', coalesce(
        has_table_privilege('service_role', oid, 'SELECT') AND has_table_privilege('service_role', oid, 'INSERT'), false) FROM relations
    UNION ALL SELECT name || ': anon/authenticated cannot read/write', coalesce(
        NOT (has_table_privilege('anon', oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR has_any_column_privilege('anon', oid, 'SELECT,INSERT,UPDATE,REFERENCES')
          OR has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR has_any_column_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,REFERENCES')), false) FROM relations
    UNION ALL SELECT 'attempts: service role lifecycle UPDATE and DELETE', coalesce(
        has_column_privilege('service_role', oid, 'status', 'UPDATE')
        AND has_column_privilege('service_role', oid, 'finished_at', 'UPDATE')
        AND has_column_privilege('service_role', oid, 'updated_at', 'UPDATE')
        AND has_column_privilege('service_role', oid, 'link_id', 'UPDATE')
        AND has_table_privilege('service_role', oid, 'DELETE'), false)
        FROM relations WHERE name = 'social_connection_diagnostic_attempts'
    UNION ALL SELECT 'events: service role append-only', coalesce(
        NOT (has_table_privilege('service_role', oid, 'UPDATE,DELETE,TRUNCATE')
             OR has_any_column_privilege('service_role', oid, 'UPDATE')), false)
        FROM relations WHERE name = 'social_connection_diagnostic_events'
    UNION ALL SELECT 'cleanup: exists and service role only', coalesce(
        has_function_privilege('service_role', oid, 'EXECUTE')
        AND NOT has_function_privilege('anon', oid, 'EXECUTE')
        AND NOT has_function_privilege('authenticated', oid, 'EXECUTE'), false) FROM cleanup
    UNION ALL SELECT 'events: FK cascade to attempts', EXISTS (
        SELECT 1 FROM pg_constraint k
        JOIN relations e ON e.oid = k.conrelid AND e.name = 'social_connection_diagnostic_events'
        JOIN relations a ON a.oid = k.confrelid AND a.name = 'social_connection_diagnostic_attempts'
        WHERE k.contype = 'f' AND k.confdeltype = 'c'
    )
    UNION ALL SELECT 'diagnostic indexes: 5 expected', count(*) = 5
        FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (
        'social_conn_diag_attempts_created_v1_idx','social_conn_diag_attempts_platform_v1_idx',
        'social_conn_diag_attempts_actor_v1_idx','social_conn_diag_attempts_link_v1_idx',
        'social_conn_diag_events_attempt_v1_idx')
    UNION ALL SELECT 'existing connections table', to_regclass('public.social_media_connections') IS NOT NULL
    UNION ALL SELECT 'existing OAuth links table', to_regclass('public.social_oauth_connection_links') IS NOT NULL
    UNION ALL SELECT 'existing promotion rules table', to_regclass('public.social_promotion_rules') IS NOT NULL
)
SELECT check_name, CASE WHEN passed THEN 'PASS' ELSE 'FAIL' END AS result
FROM checks ORDER BY check_name;
