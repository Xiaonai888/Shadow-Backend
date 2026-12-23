begin;
create or replace function public.shadow_distribution_independent_baseline(p_day date,p_story uuid)
returns table(audience text, unique_impressions bigint, unique_qualified_reads bigint, complete boolean)
language sql stable security invoker set search_path = '' as $$
with target as (
 select story_language,story_type from public.shadow_reader_visible_stories_v1 where id=p_story and status='published' and deleted_at is null limit 1
), candidates as (
 select distinct e.story_id from public.story_distribution_exposure_events e
 join public.shadow_reader_visible_stories_v1 s on s.id=e.story_id
 join target t on s.story_language=t.story_language and s.story_type=t.story_type
 where e.event_date=p_day and e.action='impression' and e.audience_cohort is not null and e.story_id<>p_story
 and s.status='published' and s.deleted_at is null
 and p_day >= (now() at time zone 'Asia/Phnom_Penh')::date-29 and p_day < (now() at time zone 'Asia/Phnom_Penh')::date
 order by e.story_id limit 100
), exposed as (
 select e.story_id,e.actor_key,e.audience_cohort,bool_or(e.action='impression') seen,bool_or(e.action='click') clicked
 from public.story_distribution_exposure_events e join candidates c on c.story_id=e.story_id
 where e.event_date=p_day and e.audience_cohort is not null
 group by e.story_id,e.actor_key,e.audience_cohort
), reads as (
 select distinct r.story_id,r.actor_key from public.story_section_rank_events r join candidates c on c.story_id=r.story_id
 where r.event_date=p_day and r.section_key='you_might_like' and r.action='read'
), actors as (
 select
   e.audience_cohort,
   e.story_id,
   e.actor_key,
   bool_or(e.seen) seen,
   bool_or(
     e.seen
     and e.clicked
     and r.actor_key is not null
   ) qualified
 from exposed e
 left join reads r
   on r.story_id = e.story_id
   and r.actor_key = e.actor_key
 group by
   e.audience_cohort,
   e.story_id,
   e.actor_key
)
select a.audience_cohort,count(*) filter(where a.seen),count(*) filter(where a.qualified),false
from actors a group by a.audience_cohort order by a.audience_cohort limit 8;
$$;
revoke all on function public.shadow_distribution_independent_baseline(date,uuid) from public,anon,authenticated;
grant execute on function public.shadow_distribution_independent_baseline(date,uuid) to service_role;
commit;
