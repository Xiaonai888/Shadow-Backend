begin;
create or replace function public.shadow_distribution_daily_report(p_day date)
returns table(story_id uuid, impressions bigint, clicks bigint, qualified_reads bigint)
language sql stable security invoker set search_path = '' as $$
 with exposed as (
 select e.story_id,e.actor_key,bool_or(e.action='impression') as seen,bool_or(e.action='click') as clicked
 from public.story_distribution_exposure_events e where e.event_date=p_day group by e.story_id,e.actor_key
 ), reads as (
 select distinct r.story_id,r.actor_key from public.story_section_rank_events r
 where r.event_date=p_day and r.section_key='you_might_like' and r.action='read'
 )
 select e.story_id,count(*) filter(where e.seen),count(*) filter(where e.seen and e.clicked),
 count(*) filter(where e.seen and e.clicked and r.actor_key is not null)
 from exposed e left join reads r on r.story_id=e.story_id and r.actor_key=e.actor_key
 group by e.story_id order by count(*) filter(where e.seen) desc,e.story_id limit 10;
$$;
revoke all on function public.shadow_distribution_daily_report(date) from public,anon,authenticated;
grant execute on function public.shadow_distribution_daily_report(date) to service_role;
commit;
