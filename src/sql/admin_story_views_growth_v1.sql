-- NEW: src/sql/admin_story_views_growth_v1.sql
-- Apply once in Supabase SQL Editor before deploying the Backend.
-- Read-only RPC. Existing view recording and existing rollup jobs remain unchanged.
begin;

-- Existing story/day index favors one-story reports; this index favors
-- aggregated daily reports without scanning unneeded history.
create index if not exists admin_story_reader_daily_day_story_growth_idx
  on public.admin_story_reader_daily (activity_day, story_id)
  include (user_id, episode_reads);

create or replace function public.get_admin_story_views_growth_v1(p_limit integer default 10)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  kh_today date := (now() at time zone 'Asia/Phnom_Penh')::date;
  start_at timestamptz := ((now() at time zone 'Asia/Phnom_Penh')::date::timestamp at time zone 'Asia/Phnom_Penh');
  response jsonb;
begin
  if p_limit is null or p_limit not in (10, 100, 500, 1000) then
    raise exception 'Invalid Story Views Growth limit' using errcode = '22023';
  end if;

  -- Reuse EXACTLY the same signals as the existing Story Analytics today
  -- report, counting each (story, reader, episode) once per day.
  -- No writes, no cron, no new view-counting attempts.
  with today_events as materialized (
    select distinct e.story_id, e.user_id, e.episode_id
    from public.admin_story_read_signals_v1(start_at, now(), null) e
    where e.story_id is not null and e.user_id is not null and e.episode_id is not null
  ),
  today_by_story as materialized (
    select e.story_id, count(*)::bigint as episode_reads,
           count(distinct e.user_id)::bigint as unique_readers
    from today_events e
    group by e.story_id
  ),
  yesterday_by_story as materialized (
    select d.story_id, sum(d.episode_reads)::bigint as episode_reads
    from public.admin_story_reader_daily d
    where d.activity_day = kh_today - 1
    group by d.story_id
  ),
  daily_history as materialized (
    select d.activity_day, sum(d.episode_reads)::bigint as episode_reads
    from public.admin_story_reader_daily d
    where d.activity_day between kh_today - 6 and kh_today - 1
    group by d.activity_day
  ),
  ranked as materialized (
    select s.id as story_id, s.title, s.story_type,
           coalesce(s.total_views, 0)::bigint as total_views,
           t.episode_reads as today_reads, t.unique_readers,
           case when snap.activity_day is not null then coalesce(y.episode_reads, 0) else null end as yesterday_reads,
           case when snap.activity_day is null or coalesce(y.episode_reads, 0) = 0 then null
             else round(100.0 * (t.episode_reads - y.episode_reads) / y.episode_reads, 1)
           end as growth_percent
    from today_by_story t
    join public.stories s on s.id = t.story_id and s.deleted_at is null
    left join yesterday_by_story y on y.story_id = t.story_id
    left join public.admin_story_reader_snapshot_days snap
      on snap.activity_day = kh_today - 1 and snap.quality = 'final'
    where t.episode_reads > 0
  ),
  limited as (
    select r.*, row_number() over(order by r.today_reads desc, r.story_id) as rank
    from ranked r
    order by r.today_reads desc, r.story_id
    limit p_limit
  ),
  chart as (
    select x.day::date as day,
           case when x.day::date = kh_today then (select count(*)::bigint from today_events)
                when snap.quality = 'final' then coalesce(h.episode_reads, 0)
                else null end as episode_reads
    from pg_catalog.generate_series((kh_today - 6)::timestamp, kh_today::timestamp, interval '1 day') x(day)
    left join public.admin_story_reader_snapshot_days snap on snap.activity_day = x.day::date
    left join daily_history h on h.activity_day = x.day::date
  )
  select pg_catalog.jsonb_build_object(
    'ok', true,
    'as_of', kh_today,
    'timezone', 'Asia/Phnom_Penh',
    'metric', 'unique_reader_episode_reads',
    'limit', p_limit,
    'summary', pg_catalog.jsonb_build_object(
      'episode_reads_today', (select count(*) from today_events),
      'unique_readers_today', (select count(distinct user_id) from today_events),
      'active_stories_today', (select count(*) from ranked),
      'total_views', (select coalesce(sum(s.total_views), 0) from public.stories s where s.deleted_at is null),
      'yesterday_complete', exists (select 1 from public.admin_story_reader_snapshot_days s where s.activity_day = kh_today - 1 and s.quality = 'final')
    ),
    'chart', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('date', c.day, 'episode_reads', c.episode_reads) order by c.day), '[]'::jsonb) from chart c),
    'items', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'rank', l.rank, 'story_id', l.story_id, 'title', l.title,
      'story_type', l.story_type, 'total_views', l.total_views,
      'today_reads', l.today_reads, 'yesterday_reads', l.yesterday_reads,
      'unique_readers', l.unique_readers, 'growth_percent', l.growth_percent
    ) order by l.rank), '[]'::jsonb) from limited l),
    'generated_at', now()
  ) into response;

  return response;
end;
$$;

revoke all on function public.get_admin_story_views_growth_v1(integer) from public, anon, authenticated;
grant execute on function public.get_admin_story_views_growth_v1(integer) to service_role;
commit;
