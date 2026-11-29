with required_functions(signature) as (
  values
    ('public.telegram_promotion_v2_slot_pulse(text)'),
    ('public.telegram_promotion_v2_slot_finish(text,text,uuid,text,text)'),
    ('public.telegram_promotion_v2_bounded_candidate_page(text,text,text,integer,integer)'),
    ('public.telegram_promotion_v2_render_update_caption(jsonb,integer,boolean,boolean,integer)'),
    ('public.telegram_promotion_v2_render_group_caption(uuid,jsonb,integer,integer)'),
    ('public.telegram_promotion_v2_refresh_completion_labels(text)'),
    ('public.telegram_promotion_v2_completion_cycle(text)'),
    ('public.telegram_promotion_v2_enqueue_update(text,uuid,jsonb)'),
    ('public.telegram_promotion_v2_enqueue_completion(text,uuid,uuid,timestamptz,jsonb)'),
    ('public.telegram_promotion_v2_priority_until(text)'),
    ('public.telegram_promotion_v2_claim_priority(text)'),
    ('public.telegram_promotion_v2_runtime_due(text)'),
    ('public.telegram_promotion_v2_claim_slot_alert(text,text)'),
    ('public.telegram_promotion_v2_finish_slot_alert(uuid,text,bigint,text)'),
    ('public.telegram_promotion_v2_slot_report(text,integer)')
), required_tables(name) as (
  values ('telegram_promotion_v2_slot_tracking'),('telegram_promotion_v2_slot_jobs'),('telegram_promotion_v2_slot_alerts')
), functions as (
  select signature,to_regprocedure(signature)::oid as oid from required_functions
), tables as (
  select name,to_regclass('public.'||name)::oid as oid from required_tables
), checks as (
  select 'RPC' as category,signature as test,
    coalesce(has_function_privilege('service_role',oid,'EXECUTE') and not has_function_privilege('anon',oid,'EXECUTE') and not has_function_privilege('authenticated',oid,'EXECUTE'),false) as passed,
    case when oid is null then 'MISSING' else 'Check service_role-only execute' end as detail
  from functions
  union all
  select 'TABLE',t.name,coalesce(c.relrowsecurity and has_table_privilege('service_role',t.oid,'SELECT') and has_table_privilege('service_role',t.oid,'INSERT') and has_table_privilege('service_role',t.oid,'UPDATE') and not has_table_privilege('anon',t.oid,'SELECT') and not has_table_privilege('authenticated',t.oid,'SELECT'),false),
    case when t.oid is null then 'MISSING' else 'Check RLS and service access' end
  from tables t left join pg_catalog.pg_class c on c.oid=t.oid
  union all
  select 'UI','enqueue_update_uses_new_caption_renderer',coalesce(position('telegram_promotion_v2_render_group_caption' in pg_get_functiondef(to_regprocedure('public.telegram_promotion_v2_enqueue_update(text,uuid,jsonb)'))) > 0,false),'Check migration 27 is active'
  union all
  select 'INDEX',name,to_regclass('public.'||name) is not null,'Check reliability indexes'
  from (values ('telegram_promotion_v2_slot_jobs_due_idx'),('telegram_promotion_v2_slot_jobs_deadline_idx'),('telegram_promotion_v2_slot_alert_claim_idx'),('telegram_promotion_v2_slot_jobs_report_idx')) i(name)
)
select category,test,passed,detail from checks
union all
select 'SUMMARY','DATABASE_PREFLIGHT',bool_and(passed),count(*) filter(where passed)::text||'/'||count(*)::text||' checks passed' from checks
order by category,test;
