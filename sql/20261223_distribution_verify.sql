-- Read-only deployment verification; no event scans or writes.
with expected(kind,name,signature) as (values
 ('table','exposure events','public.story_distribution_exposure_events'),
 ('table','lifecycle state','public.story_distribution_lifecycle_state'),
 ('table','section rank events','public.story_section_rank_events'),
 ('function','daily report','public.shadow_distribution_daily_report(date)'),
 ('function','cleanup','public.shadow_distribution_cleanup()'),
 ('function','atomic write','public.shadow_distribution_save_states(jsonb)'),
 ('function','audience samples','public.shadow_distribution_audience_samples(date,uuid)')
)
select name, case when kind='table' then to_regclass(signature) is not null else to_regprocedure(signature) is not null end as installed from expected;
