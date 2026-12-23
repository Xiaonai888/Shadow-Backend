begin;

create or replace function public.shadow_distribution_audience_samples(
  p_day date,
  p_after uuid default null
)
returns table (
  story_id uuid,
  audience text,
  unique_impressions bigint,
  unique_clicks bigint,
  unique_qualified_reads bigint,
  complete boolean
)
language sql
stable
security invoker
set search_path = ''
as $$
  with candidates as (
    select distinct e.story_id
    from public.story_distribution_exposure_events e
    where e.event_date = p_day
      and e.action = 'impression'
      and (
        p_after is null
        or e.story_id > p_after
      )
      and p_day >=
        (now() at time zone 'Asia/Phnom_Penh')::date - 29
      and p_day <
        (now() at time zone 'Asia/Phnom_Penh')::date
    order by e.story_id
    limit 100
  ),

  exposed as (
    select
      e.story_id,
      e.actor_key,
      bool_or(e.action = 'impression') as seen,
      bool_or(e.action = 'click') as clicked
    from public.story_distribution_exposure_events e
    join candidates c
      on c.story_id = e.story_id
    where e.event_date = p_day
    group by e.story_id, e.actor_key
  ),

  reads as (
    select distinct
      r.story_id,
      r.actor_key
    from public.story_section_rank_events r
    join candidates c
      on c.story_id = r.story_id
    where r.event_date = p_day
      and r.section_key = 'you_might_like'
      and r.action = 'read'
  )

  select
    e.story_id,
    concat(
      s.story_language,
      ':',
      s.story_type
    ) as audience,

    count(*) filter (
      where e.seen
    ) as unique_impressions,

    count(*) filter (
      where e.seen and e.clicked
    ) as unique_clicks,

    count(*) filter (
      where e.seen
        and e.clicked
        and r.actor_key is not null
    ) as unique_qualified_reads,

    false as complete

  from exposed e

  join public.shadow_reader_visible_stories_v1 s
    on s.id = e.story_id

  left join reads r
    on r.story_id = e.story_id
    and r.actor_key = e.actor_key

  where s.status = 'published'
    and s.deleted_at is null

  group by
    e.story_id,
    s.story_language,
    s.story_type

  order by e.story_id;

$$;

revoke all on function
  public.shadow_distribution_audience_samples(date, uuid)
from public, anon, authenticated;

grant execute on function
  public.shadow_distribution_audience_samples(date, uuid)
to service_role;

commit;
