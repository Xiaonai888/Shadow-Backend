-- Metadata-only preflight. Does not read individual financial records or modify anything.
begin read only;
set local statement_timeout = '15s';
with target_tables as (
  select c.oid, c.relname, c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind in ('r','p','v','m')
  and (c.relname in ('author_earnings','author_income_report_daily','author_loyalty_reward_progress','author_quest_progress','author_pages')
       or c.relname ~* '(pdf.*(income|earning|payment|order)|author.*(balance|lifetime|income_summary))')
), target_triggers as (
  select t.tgrelid, t.tgfoid, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) as definition
  from pg_trigger t join target_tables r on r.oid=t.tgrelid
  where not t.tgisinternal
), target_functions as (
  select p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as arguments,
    pg_get_functiondef(p.oid) as definition
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.prokind='f'
    and (p.proname in ('get_author_loyalty_reward_state','sync_author_loyalty_reward','get_author_income_dashboard_totals_v1')
      or p.oid in (select tgfoid from target_triggers))
)
select jsonb_build_object(
 'tables', coalesce((select jsonb_agg(jsonb_build_object('name',r.relname,'rls',r.relrowsecurity,'columns',
  (select jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'not_null',a.attnotnull) order by a.attnum)
   from pg_attribute a where a.attrelid=r.oid and a.attnum>0 and not a.attisdropped),
  'constraints',(select jsonb_agg(pg_get_constraintdef(c.oid)) from pg_constraint c where c.conrelid=r.oid),
  'indexes',(select jsonb_agg(pg_get_indexdef(i.indexrelid)) from pg_index i where i.indrelid=r.oid)) order by r.relname) from target_tables r),'[]'::jsonb),
 'triggers',coalesce((select jsonb_agg(to_jsonb(t)||jsonb_build_object('table',r.relname)) from target_triggers t join target_tables r on r.oid=t.tgrelid),'[]'::jsonb),
 'functions',coalesce((select jsonb_agg(to_jsonb(f) order by f.proname) from target_functions f),'[]'::jsonb)
) as income_protection_preflight;
commit;
