WITH v1 AS (
  SELECT public.shadow_security_report_metadata_v1() AS data
),
v2 AS (
  SELECT public.shadow_security_report_metadata_v2() AS data
),
checks AS (
  SELECT 'v1 table: ' || (x->>'name') AS check_name,
    (
      (x->>'present')::boolean
      AND (x->>'rls')::boolean
      AND NOT (x->>'anon_access')::boolean
      AND NOT (x->>'authenticated_access')::boolean
      AND (x->>'writer_access')::boolean
    ) AS passed
  FROM v1
  CROSS JOIN LATERAL jsonb_array_elements(data->'tables') x

  UNION ALL

  SELECT 'v1 function: ' || (x->>'name'),
    (
      (x->>'present')::boolean
      AND NOT (x->>'security_definer')::boolean
      AND NOT (x->>'anon_access')::boolean
      AND NOT (x->>'authenticated_access')::boolean
      AND (x->>'writer_access')::boolean
    )
  FROM v1
  CROSS JOIN LATERAL jsonb_array_elements(data->'functions') x

  UNION ALL

  SELECT 'v2 audit table: ' || (x->>'name'),
    (
      (x->>'present')::boolean
      AND (x->>'rls')::boolean
      AND NOT (x->>'anon_access')::boolean
      AND NOT (x->>'authenticated_access')::boolean
      AND (x->>'service_read')::boolean
      AND NOT (x->>'unexpected_service_write')::boolean
    )
  FROM v2
  CROSS JOIN LATERAL jsonb_array_elements(data->'tables') x

  UNION ALL

  SELECT 'v2 function: ' || (x->>'name'),
    (
      (x->>'present')::boolean
      AND (x->>'security_definer')::boolean =
          (x->>'expected_definer')::boolean
      AND (x->>'locked_search_path')::boolean
      AND NOT (x->>'anon_access')::boolean
      AND NOT (x->>'authenticated_access')::boolean
      AND NOT (x->>'public_execute')::boolean
      AND (x->>'service_execute')::boolean
    )
  FROM v2
  CROSS JOIN LATERAL jsonb_array_elements(data->'functions') x

  UNION ALL

  SELECT 'v1 expected object counts',
    jsonb_array_length(data->'tables') = 3
    AND jsonb_array_length(data->'functions') = 4
  FROM v1

  UNION ALL

  SELECT 'v2 expected object counts',
    jsonb_array_length(data->'tables') = 3
    AND jsonb_array_length(data->'functions') = 5
  FROM v2

  UNION ALL

  SELECT 'service role cannot delete report runs',
    NOT has_table_privilege(
      'service_role',
      'public.shadow_security_report_runs',
      'DELETE,TRUNCATE'
    )

  UNION ALL

  SELECT 'service role cannot directly update findings',
    NOT has_any_column_privilege(
      'service_role',
      'public.shadow_security_report_findings',
      'UPDATE'
    )

  UNION ALL

  SELECT 'service role cannot directly update report runs',
    NOT has_any_column_privilege(
      'service_role',
      'public.shadow_security_report_runs',
      'UPDATE'
    )
)
SELECT
  check_name,
  COALESCE(passed, false) AS passed
FROM checks
ORDER BY check_name;
