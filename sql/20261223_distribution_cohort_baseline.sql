begin;
create or replace function public.shadow_distribution_cohort_baseline(p_day date, p_story uuid)
returns table(audience text, unique_impressions bigint, unique_clicks bigint, unique_qualified_reads bigint, complete boolean)
language sql stable security invoker set search_path = '' as $$
with exposed as (
 select e.story_id,e.actor_key,e.audience_cohort,
 bool_or(e.action='impression') as seen,bool_or(e.action='click') as clicked
 from public.story_distribution_exposure_events e
 where e.event_date=p_day and e.audience_cohort is not null
 and p_day >= (now() at time zone 'Asia/Phnom_Penh')::date-29
 and p_day < (now() at time zone 'Asia/Phnom_Penh')::date
 and e.story_id=p_story
 group by e.story_id,e.actor_key,e.audience_cohort
), reads as (
 select distinct r.actor_key from public.story_section_rank_events r
 where r.event_date=p_day and r.story_id=p_story and r.section_key='you_might_like' and r.action='read'
)
select e.audience_cohort,count(*) filter(where e.seen),count(*) filter(where e.seen and e.clicked),count(*) filter(where e.seen and e.clicked and r.actor_key is not null),false
from exposed e left join reads r on r.actor_key=e.actor_key
group by e.audience_cohort order by e.audience_cohort limit 8;
$$;
revoke all on function public.shadow_distribution_cohort_baseline(date,uuid) from public,anon,authenticated;
grant execute on function public.shadow_distribution_cohort_baseline(date,uuid) to service_role;
commit;
