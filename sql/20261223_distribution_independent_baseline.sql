begin;
create or replace function public.shadow_distribution_independent_baseline(p_day date,p_story uuid)
returns table(audience text,unique_impressions bigint,unique_qualified_reads bigint,complete boolean)
language sql stable security invoker set search_path='' as $$
with target as (
 select story_language,story_type from public.shadow_reader_visible_stories_v1 where id=p_story and status='published' and deleted_at is null limit 1
), candidates as (
 select distinct e.story_id from public.story_distribution_exposure_events e
 join public.shadow_reader_visible_stories_v1 s on s.id=e.story_id join target t on s.story_language=t.story_language and s.story_type=t.story_type
 where e.event_date=p_day and e.action='impression' and e.audience_cohort is not null and e.story_id<>p_story and s.status='published' and s.deleted_at is null
 and p_day between (now() at time zone 'Asia/Phnom_Penh')::date-29 and (now() at time zone 'Asia/Phnom_Penh')::date-1
 order by e.story_id limit 100
), exposed as (
 select e.story_id,e.actor_key,min(e.audience_cohort) cohort,bool_or(e.action='impression') seen,bool_or(e.action='click') clicked
 from public.story_distribution_exposure_events e join candidates c on c.story_id=e.story_id
 where e.event_date=p_day and not exists(select 1 from public.story_distribution_exposure_events x where x.event_date=p_day and x.story_id=p_story and x.actor_key=e.actor_key)
 group by e.story_id,e.actor_key having count(distinct e.audience_cohort)=1 and bool_and(e.audience_cohort is not null)
), chosen as (
 select distinct on(actor_key) story_id,actor_key,cohort,clicked from exposed where seen order by actor_key,md5(story_id::text || actor_key || p_day::text),story_id
), reads as (
 select distinct r.story_id,r.actor_key from public.story_section_rank_events r join candidates c on c.story_id=r.story_id where r.event_date=p_day and r.section_key='you_might_like' and r.action='read'
)
select c.cohort,count(*),count(*) filter(where c.clicked and r.actor_key is not null),count(*)>=300
from chosen c left join reads r on r.story_id=c.story_id and r.actor_key=c.actor_key group by c.cohort order by c.cohort limit 8;
$$;
revoke all on function public.shadow_distribution_independent_baseline(date,uuid) from public,anon,authenticated;
grant execute on function public.shadow_distribution_independent_baseline(date,uuid) to service_role;
commit;
