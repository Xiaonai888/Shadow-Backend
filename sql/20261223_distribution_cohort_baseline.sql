begin;
create or replace function public.shadow_distribution_cohort_baseline(p_day date,p_story uuid)
returns table(audience text,unique_impressions bigint,unique_clicks bigint,unique_qualified_reads bigint,complete boolean)
language sql stable security invoker set search_path='' as $$
with exposed as (
 select actor_key,min(audience_cohort) cohort,bool_or(action='impression') seen,bool_or(action='click') clicked
 from public.story_distribution_exposure_events
 where event_date=p_day and story_id=p_story
 and p_day between (now() at time zone 'Asia/Phnom_Penh')::date-29 and (now() at time zone 'Asia/Phnom_Penh')::date-1
 group by actor_key
 having count(distinct audience_cohort)=1 and bool_and(audience_cohort is not null)
), reads as (
 select distinct actor_key from public.story_section_rank_events where event_date=p_day and story_id=p_story and section_key='you_might_like' and action='read'
)
select e.cohort,count(*) filter(where seen),count(*) filter(where seen and clicked),count(*) filter(where seen and clicked and r.actor_key is not null),
 count(*) filter(where seen)>=30
from exposed e left join reads r using(actor_key) group by e.cohort order by e.cohort limit 8;
$$;
revoke all on function public.shadow_distribution_cohort_baseline(date,uuid) from public,anon,authenticated;
grant execute on function public.shadow_distribution_cohort_baseline(date,uuid) to service_role;
commit;
