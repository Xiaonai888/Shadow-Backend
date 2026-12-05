-- Shadow Central SEO Stage 06: READ ONLY schema preflight. Do not execute until
-- owner requests SQL verification. This is NOT an installation/migration.
-- No user/story data, counts, DDL, DML, RPC calls, locks on story rows or full scans.
-- The next source implementation must validate its eligibility rules against the
-- actual database and preserve existing member-only and age/visibility policies.
with required(table_name, column_name) as (
  values
    ('stories','id'),('stories','title'),('stories','story_language'),
    ('stories','status'),('stories','deleted_at'),('stories','updated_at'),
    ('stories','is_adult'),('stories','access_type'),('stories','is_shadow_exclusive'),
    ('stories','exclusive_status'),('stories','admin_visibility_status'),
    ('stories','ranking_visibility_status'),('stories','author_id'),('stories','user_id'),
    ('episodes','id'),('episodes','story_id'),('episodes','status'),
    ('episodes','deleted_at'),('episodes','first_published_at'),
    ('author_pages','id'),('author_pages','status'),
    ('users','id'),('users','is_active')
), column_check as (
  select 'column'::text as check_type, r.table_name||'.'||r.column_name as item,
    case when c.column_name is null then 'MISSING' else 'PASS' end as result,
    coalesce(c.data_type||' / '||c.udt_name||' / nullable='||c.is_nullable,'') as detail
  from required r left join information_schema.columns c
    on c.table_schema='public' and c.table_name=r.table_name and c.column_name=r.column_name
), index_info as (
  select 'index'::text, tablename||'.'||indexname, 'REVIEW', indexdef
  from pg_indexes where schemaname='public' and tablename in ('stories','episodes','author_pages','users')
), constraints_info as (
  select 'constraint'::text, t.relname||'.'||c.conname, 'REVIEW', pg_get_constraintdef(c.oid)
  from pg_constraint c join pg_class t on t.oid=c.conrelid
  join pg_namespace n on n.oid=t.relnamespace
  where n.nspname='public' and t.relname in ('stories','episodes','author_pages','users') and c.contype in ('c','f','p','u')
), trigger_info as (
  select 'trigger'::text, event_object_table||'.'||trigger_name||'.'||event_manipulation,
    'REVIEW', action_timing||' '||action_orientation||' '||action_statement
  from information_schema.triggers where event_object_schema='public'
  and event_object_table in ('stories','episodes','author_pages','users')
), rpc_info as (
  select 'rpc'::text, 'shadow_seo_catalog_page_v1',
    case when exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname='shadow_seo_catalog_page_v1') then 'REVIEW' else 'NOT_INSTALLED' end,
    'Expected to be absent before the source migration; do not enable runtime yet.'
)
select * from column_check union all select * from index_info
union all select * from constraints_info union all select * from trigger_info
union all select * from rpc_info order by 1,2;
