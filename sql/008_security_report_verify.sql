-- Manual read-only verification AFTER 001-007. Run as trusted SQL Editor operator.
-- No inserts, deletes, real incidents, or permission changes. Each row is a check.
-- All checks should be true. This is NOT a functional test of the RPCs.
with v1 as (select public.shadow_security_report_metadata_v1() as data),
     v2 as (select public.shadow_security_report_metadata_v2() as data),
     checks as (
       select 'v1 table: '||(x->>'name') as check_name,
         ((x->>'present')::boolean and (x->>'rls')::boolean and not (x->>'anon_access')::boolean
          and not (x->>'authenticated_access')::boolean and (x->>'writer_access')::boolean) as passed
       from v1 cross join lateral jsonb_array_elements(data->'tables') x
       union all
       select 'v1 function: '||(x->>'name'),
         ((x->>'present')::boolean and not (x->>'security_definer')::boolean and not (x->>'anon_access')::boolean
          and not (x->>'authenticated_access')::boolean and (x->>'writer_access')::boolean)
       from v1 cross join lateral jsonb_array_elements(data->'functions') x
       union all
       select 'v2 audit table: '||(x->>'name'),
         ((x->>'present')::boolean and (x->>'rls')::boolean and not (x->>'anon_access')::boolean
          and not (x->>'authenticated_access')::boolean and (x->>'service_read')::boolean and not (x->>'unexpected_service_write')::boolean)
       from v2 cross join lateral jsonb_array_elements(data->'tables') x
       union all
       select 'v2 function: '||(x->>'name'),
         ((x->>'present')::boolean and (x->>'security_definer')::boolean=(x->>'expected_definer')::boolean
          and (x->>'locked_search_path')::boolean and not (x->>'anon_access')::boolean and not (x->>'authenticated_access')::boolean
          and not (x->>'public_execute')::boolean and (x->>'service_execute')::boolean)
       from v2 cross join lateral jsonb_array_elements(data->'functions') x
       union all select 'v1 expected object counts',jsonb_array_length(data->'tables')=3 and jsonb_array_length(data->'functions')=4 from v1
       union all select 'v2 expected object counts',jsonb_array_length(data->'tables')=3 and jsonb_array_length(data->'functions')=5 from v2
       union all select 'service role cannot delete report runs',not has_table_privilege('service_role','public.shadow_security_report_runs','DELETE,TRUNCATE')
       union all select 'service role cannot directly update findings',not has_any_column_privilege('service_role','public.shadow_security_report_findings','UPDATE')
       union all select 'service role cannot directly update report runs',not has_any_column_privilege('service_role','public.shadow_security_report_runs','UPDATE')
     )
select check_name,coalesce(passed,false) as passed from checks order by check_name;
