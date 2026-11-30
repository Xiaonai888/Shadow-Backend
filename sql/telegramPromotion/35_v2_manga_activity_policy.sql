begin;

create or replace function public.telegram_promotion_v2_active_window(p_story_type text)
returns interval language sql immutable security invoker set search_path='' as $$
select case when lower(trim(coalesce(p_story_type,'')))='manga' then interval '90 days' else interval '30 days' end;
$$;
revoke all on function public.telegram_promotion_v2_active_window(text) from public,anon,authenticated;
grant execute on function public.telegram_promotion_v2_active_window(text) to service_role;


create or replace function public.telegram_promotion_v2_candidate_page(p_language text,p_topic text,p_seed text,p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$
with scope as (
 select (now() at time zone 'Asia/Phnom_Penh')::date as day
 where p_language in ('km','en') and p_topic in ('gl','bl','romance','fantasy','comedy','trending','hidden','completed','short','new','similar','night','solo')
 and p_offset between 0 and 900 and length(p_seed) between 1 and 100
), visible as materialized (
 select s.id,s.author_id,s.story_status,s.story_type,s.total_views,s.created_at,r.last_activity_at,coalesce(a.page_name,a.page_username,'') as author_name
 from public.shadow_reader_visible_stories_v1 v join public.stories s on s.id=v.id
 join public.author_pages a on a.id=s.author_id
 left join public.reader_presence r on r.user_id=a.user_id
 cross join scope x
 where public.telegram_promotion_language_v1(s.story_language)=p_language
 and s.status='published' and s.deleted_at is null and s.is_adult is not true
 and coalesce(s.admin_visibility_status,'active') in ('','active') and coalesce(s.ranking_visibility_status,'visible')='visible'
 and (s.is_shadow_exclusive is not true or s.exclusive_status='approved')
 and a.status='active' and coalesce(a.ranking_visibility_status,'visible')='visible'
 and nullif(trim(s.cover_url),'') is not null
 and (lower(s.story_status)='completed' or r.last_activity_at between now()-public.telegram_promotion_v2_active_window(s.story_type::text) and now())
 and (p_topic not in ('completed','short') or lower(s.story_status)='completed')
 and (p_topic<>'short' or lower(coalesce(s.story_type,'novel')) in ('novel','manga','short','short_story','short_novel'))
 and (p_topic not in ('gl','bl','romance','fantasy','comedy') or exists (
   select 1 from jsonb_array_elements_text(jsonb_build_array(s.main_genre)||coalesce(to_jsonb(s.tags),'[]'::jsonb)) t(value)
   where case lower(regexp_replace(trim(t.value),'[[:space:]_-]+',' ','g'))
     when 'girls love' then 'gl' when 'girls'' love' then 'gl' when 'boys love' then 'bl' when 'boys'' love' then 'bl'
     when 'ស្នេហា' then 'romance' when 'កំប្លែង' then 'comedy' when 'ស្រមើស្រមៃ' then 'fantasy'
     else lower(regexp_replace(trim(t.value),'[[:space:]_-]+',' ','g')) end=p_topic
 ))
), coverage as (
 select x.day,exists(select 1 from public.trending_story_daily_snapshots where snapshot_day=x.day)
 and exists(select 1 from public.trending_story_daily_snapshots where snapshot_day=x.day-7) as ready
 from scope x where p_topic in ('trending','night')
), weekly as (
 select v.id,case when c.ready then greatest(0,coalesce(n.total_views-w.total_views,
 case when v.created_at>=((c.day-6)::timestamp at time zone 'Asia/Phnom_Penh') then n.total_views end,0))::bigint
 else coalesce(f.reads,0)::bigint end as activity
 from visible v cross join coverage c
 left join public.trending_story_daily_snapshots n on n.story_id=v.id and n.snapshot_day=c.day
 left join public.trending_story_daily_snapshots w on w.story_id=v.id and w.snapshot_day=c.day-7
 left join lateral (select sum(d.episode_reads) as reads from public.admin_story_reader_daily d where not c.ready and d.story_id=v.id and d.activity_day>=c.day-7 and d.activity_day<c.day) f on true
), exposure as materialized (
 select h.story_id,max(coalesce(h.sent_at,h.updated_at)) as last_at,bool_or(h.status in ('ready','sending')) as pending
 from public.telegram_promotion_v2_exposure_history h join visible v on v.id=h.story_id
 where h.language=p_language group by h.story_id
), batch as materialized (
 select v.*,coalesce(w.activity,0) as activity,e.last_at
 from visible v left join weekly w on w.id=v.id left join exposure e on e.story_id=v.id
 where not coalesce(e.pending,false) and (p_topic<>'trending' or w.activity>0)
 order by case when e.last_at>=now()-interval '14 days' then 1 else 0 end,
 case when p_topic='trending' then w.activity end desc nulls last,
 case when p_topic='hidden' then v.total_views end asc nulls last,
 e.last_at asc nulls first,md5(v.id::text||p_seed),v.id
 limit 100 offset greatest(0,least(900,coalesce(p_offset,0)))
), summaries as (
 select * from public.smart_ad_episode_summaries_v1(array(select id from batch))
), eligible as (
 select b.*,x.first_episode_id,x.published_episode_count,x.last_episode_published_at
 from batch b join summaries x on x.story_id=b.id
 join public.episodes e on e.id=x.first_episode_id and e.story_id=b.id
 where x.published_episode_count>=5 and e.is_adult is not true
 and (e.scheduled_at is null or e.scheduled_at<=now())
 and (lower(b.story_status)='completed' or x.last_episode_published_at between now()-public.telegram_promotion_v2_active_window(b.story_type::text) and now())
 and (p_topic<>'short' or lower(coalesce(b.story_type,'novel')) in ('short','short_story','short_novel') or x.published_episode_count between 5 and 9)
 and (p_topic<>'new' or coalesce(e.first_published_at,e.published_at)>=now()-interval '14 days')
), rows as (
 select b.id,jsonb_build_object(
 'story',jsonb_build_object('id',s.id,'title',s.title,'story_language',s.story_language,'story_type',s.story_type,'story_status',s.story_status,'status',s.status,'deleted_at',s.deleted_at,'admin_visibility_status',s.admin_visibility_status,'ranking_visibility_status',s.ranking_visibility_status,'is_adult',s.is_adult,'is_shadow_exclusive',s.is_shadow_exclusive,'exclusive_status',s.exclusive_status,'author_id',s.author_id,'cover_url',s.cover_url,'main_genre',s.main_genre,'tags',s.tags,'total_views',s.total_views),
 'episode',jsonb_build_object('id',e.id,'story_id',e.story_id,'title',e.title,'episode_number',e.episode_number,'status',e.status,'deleted_at',e.deleted_at,'is_adult',e.is_adult,'first_published_at',coalesce(e.first_published_at,e.published_at),'published_at',e.published_at,'scheduled_at',e.scheduled_at),
 'activity7',b.activity,'authorLastActiveAt',b.last_activity_at,'lastEpisodePublishedAt',b.last_episode_published_at,'publishedEpisodeCount',b.published_episode_count,'authorName',b.author_name) as item
 from eligible b join public.stories s on s.id=b.id join public.episodes e on e.id=b.first_episode_id
), history as (
 select distinct on (h.story_id) h.story_id,h.language,h.status,h.sent_at,h.updated_at
 from public.telegram_promotion_v2_exposure_history h join rows r on r.id=h.story_id
 where h.language=p_language
 order by h.story_id,(h.status in ('ready','sending')) desc,coalesce(h.sent_at,h.updated_at) desc,h.queue_id
), captions as (
 select distinct on (h.caption_id) h.caption_id,h.language,h.topic,h.status,h.sent_at,h.updated_at
 from public.telegram_promotion_v2_caption_history h
 where h.language=p_language and (h.status in ('ready','sending') or coalesce(h.sent_at,h.updated_at)>=now()-interval '7 days')
 order by h.caption_id,(h.status in ('ready','sending')) desc,coalesce(h.sent_at,h.updated_at) desc,h.queue_id
)
select jsonb_build_object('scanned',(select count(*) from batch),
 'candidates',coalesce((select jsonb_agg(item order by id) from rows),'[]'::jsonb),
 'history',coalesce((select jsonb_agg(to_jsonb(h)) from history h),'[]'::jsonb),
 'captions',coalesce((select jsonb_agg(to_jsonb(c)) from captions c),'[]'::jsonb));
$$;

revoke all on function public.telegram_promotion_v2_candidate_page(text,text,text,integer) from public,anon,authenticated;
grant execute on function public.telegram_promotion_v2_candidate_page(text,text,text,integer) to service_role;

create or replace function public.telegram_promotion_v2_bounded_candidate_page(p_language text,p_topic text,p_seed text,p_offset integer default 0,p_limit integer default 100)
returns jsonb language sql stable security invoker set search_path='' as $$
with scope as (
 select (now() at time zone 'Asia/Phnom_Penh')::date as day
 where p_language in ('km','en') and p_topic in ('gl','bl','romance','fantasy','comedy','trending','hidden','completed','short','new','similar','night','solo')
 and p_offset between 0 and 999 and p_limit in (10,25,100) and p_offset+p_limit<=1000 and length(p_seed) between 1 and 100
), visible as (
 select s.id,s.author_id,s.story_status,s.story_type,s.total_views,s.created_at,r.last_activity_at,coalesce(a.page_name,a.page_username,'') as author_name
 from public.shadow_reader_visible_stories_v1 v join public.stories s on s.id=v.id
 join public.author_pages a on a.id=s.author_id
 left join public.reader_presence r on r.user_id=a.user_id
 cross join scope x
 where public.telegram_promotion_language_v1(s.story_language)=p_language
 and s.status='published' and s.deleted_at is null and s.is_adult is not true
 and coalesce(s.admin_visibility_status,'active') in ('','active') and coalesce(s.ranking_visibility_status,'visible')='visible'
 and (s.is_shadow_exclusive is not true or s.exclusive_status='approved')
 and a.status='active' and coalesce(a.ranking_visibility_status,'visible')='visible'
 and nullif(trim(s.cover_url),'') is not null
 and (lower(s.story_status)='completed' or r.last_activity_at between now()-public.telegram_promotion_v2_active_window(s.story_type::text) and now())
 and (p_topic not in ('completed','short') or lower(s.story_status)='completed')
 and (p_topic<>'short' or lower(coalesce(s.story_type,'novel')) in ('novel','manga','short','short_story','short_novel'))
 and (p_topic not in ('gl','bl','romance','fantasy','comedy') or exists (
   select 1 from jsonb_array_elements_text(jsonb_build_array(s.main_genre)||coalesce(to_jsonb(s.tags),'[]'::jsonb)) t(value)
   where case lower(regexp_replace(trim(t.value),'[[:space:]_-]+',' ','g'))
     when 'girls love' then 'gl' when 'girls'' love' then 'gl' when 'boys love' then 'bl' when 'boys'' love' then 'bl'
     when 'ស្នេហា' then 'romance' when 'កំប្លែង' then 'comedy' when 'ស្រមើស្រមៃ' then 'fantasy'
     else lower(regexp_replace(trim(t.value),'[[:space:]_-]+',' ','g')) end=p_topic
 ))
), batch as materialized (
 select v.* from visible v
 order by case when p_topic='hidden' then v.total_views end asc nulls last,
 md5(v.id::text||p_seed),v.id
 limit case when p_limit in (10,25,100) then p_limit else 0 end
 offset greatest(0,least(999,coalesce(p_offset,0)))
), coverage as (
 select x.day,exists(select 1 from public.trending_story_daily_snapshots where snapshot_day=x.day)
 and exists(select 1 from public.trending_story_daily_snapshots where snapshot_day=x.day-7) as ready
 from scope x where p_topic in ('trending','night')
), weekly as (
 select v.id,case when c.ready then greatest(0,coalesce(n.total_views-w.total_views,
 case when v.created_at>=((c.day-6)::timestamp at time zone 'Asia/Phnom_Penh') then n.total_views end,0))::bigint
 else coalesce(f.reads,0)::bigint end as activity
 from batch v cross join coverage c
 left join public.trending_story_daily_snapshots n on n.story_id=v.id and n.snapshot_day=c.day
 left join public.trending_story_daily_snapshots w on w.story_id=v.id and w.snapshot_day=c.day-7
 left join lateral (select sum(d.episode_reads) as reads from public.admin_story_reader_daily d where not c.ready and d.story_id=v.id and d.activity_day>=c.day-7 and d.activity_day<c.day) f on true
), summaries as (
 select * from public.smart_ad_episode_summaries_v1(array(select id from batch))
), eligible as (
 select b.*,coalesce(w.activity,0) as activity,x.first_episode_id,x.published_episode_count,x.last_episode_published_at
 from batch b join summaries x on x.story_id=b.id
 left join weekly w on w.id=b.id
 join public.episodes e on e.id=x.first_episode_id and e.story_id=b.id
 where x.published_episode_count>=5 and e.is_adult is not true
 and (p_topic<>'trending' or w.activity>0)
 and (e.scheduled_at is null or e.scheduled_at<=now())
 and (lower(b.story_status)='completed' or x.last_episode_published_at between now()-public.telegram_promotion_v2_active_window(b.story_type::text) and now())
 and (p_topic<>'short' or lower(coalesce(b.story_type,'novel')) in ('short','short_story','short_novel') or x.published_episode_count between 5 and 9)
 and (p_topic<>'new' or coalesce(e.first_published_at,e.published_at)>=now()-interval '14 days')
), rows as (
 select b.id,jsonb_build_object(
 'story',jsonb_build_object('id',s.id,'title',s.title,'story_language',s.story_language,'story_type',s.story_type,'story_status',s.story_status,'status',s.status,'deleted_at',s.deleted_at,'admin_visibility_status',s.admin_visibility_status,'ranking_visibility_status',s.ranking_visibility_status,'is_adult',s.is_adult,'is_shadow_exclusive',s.is_shadow_exclusive,'exclusive_status',s.exclusive_status,'author_id',s.author_id,'cover_url',s.cover_url,'main_genre',s.main_genre,'tags',s.tags,'total_views',s.total_views),
 'episode',jsonb_build_object('id',e.id,'story_id',e.story_id,'title',e.title,'episode_number',e.episode_number,'status',e.status,'deleted_at',e.deleted_at,'is_adult',e.is_adult,'first_published_at',coalesce(e.first_published_at,e.published_at),'published_at',e.published_at,'scheduled_at',e.scheduled_at),
 'activity7',b.activity,'authorLastActiveAt',b.last_activity_at,'lastEpisodePublishedAt',b.last_episode_published_at,'publishedEpisodeCount',b.published_episode_count,'authorName',b.author_name) as item
 from eligible b join public.stories s on s.id=b.id join public.episodes e on e.id=b.first_episode_id
), history as (
 select distinct on (h.story_id) h.story_id,h.language,h.status,h.sent_at,h.updated_at
 from public.telegram_promotion_v2_exposure_history h join rows r on r.id=h.story_id
 where h.language=p_language
 order by h.story_id,(h.status in ('ready','sending')) desc,coalesce(h.sent_at,h.updated_at) desc,h.queue_id
), captions as (
 select distinct on (h.caption_id) h.caption_id,h.language,h.topic,h.status,h.sent_at,h.updated_at
 from public.telegram_promotion_v2_caption_history h
 where h.language=p_language and (h.status in ('ready','sending') or coalesce(h.sent_at,h.updated_at)>=now()-interval '7 days')
 order by h.caption_id,(h.status in ('ready','sending')) desc,coalesce(h.sent_at,h.updated_at) desc,h.queue_id
)
select jsonb_build_object('scanned',(select count(*) from batch),
 'candidates',coalesce((select jsonb_agg(item order by id) from rows),'[]'::jsonb),
 'history',coalesce((select jsonb_agg(to_jsonb(h)) from history h),'[]'::jsonb),
 'captions',coalesce((select jsonb_agg(to_jsonb(c)) from captions c),'[]'::jsonb));
$$;

revoke all on function public.telegram_promotion_v2_bounded_candidate_page(text,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.telegram_promotion_v2_bounded_candidate_page(text,text,text,integer,integer) to service_role;

create or replace function public.telegram_promotion_v2_enqueue_optional(p_language text,p_slot text,p_post_type text,p_topic text,p_caption_id text,p_items jsonb,p_payload jsonb,p_due_at timestamptz,p_expires_at timestamptz,p_cooldown_days integer default 14)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  v_settings public.telegram_promotion_settings%rowtype;
  v_id uuid;
  v_count integer;
  v_first jsonb;
  v_item jsonb;
  v_day date := (now() at time zone 'Asia/Phnom_Penh')::date;
  v_position integer := 0;
begin
  if p_language is null or p_language not in ('km','en') or p_slot is null or p_slot !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' or p_post_type is null or p_post_type not in ('solo','group') or p_topic is null or p_topic not in ('gl','bl','romance','fantasy','comedy','trending','hidden','completed','short','new','similar','night','author') then raise exception 'Invalid optional promotion'; end if;
  if p_due_at is null or p_expires_at is null or p_expires_at<=now() or p_expires_at<=p_due_at then return null; end if;
  if p_cooldown_days is null or (p_topic='night' and p_cooldown_days not in (1,3,7,14)) or (p_topic<>'night' and p_cooldown_days<>14) then raise exception 'Invalid cooldown'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'Invalid optional payload'; end if;
  v_count:=jsonb_array_length(p_items);
  if (p_post_type='solo' and v_count<>1) or (p_post_type='group' and v_count not between 3 and 5) or (p_topic='night' and (p_post_type<>'group' or v_count<>3)) then raise exception 'Invalid group size'; end if;
  if p_post_type='group' then
    if nullif(p_caption_id,'') is null or jsonb_typeof(p_payload->'media') is distinct from 'array' then raise exception 'Invalid group payload'; end if;
    if jsonb_array_length(p_payload->'media')<>v_count then raise exception 'Invalid group media count'; end if;
  end if;
  if (select count(distinct (j->>'storyId')::uuid) from jsonb_array_elements(p_items) j)<>v_count then raise exception 'Duplicate or missing story'; end if;
  select * into v_settings from public.telegram_promotion_settings where language=p_language for update;
  if not found or not v_settings.enabled or v_settings.channel_id is null then return null; end if;
  select id into v_id from public.telegram_promotion_queue where language=p_language and job_key='slot:'||p_slot;
  if found then return v_id; end if;
  if exists(select 1 from jsonb_array_elements(p_items) j join public.telegram_promotion_v2_exposure_history h on h.story_id=(j->>'storyId')::uuid and h.language=p_language where h.status in ('ready','sending') or coalesce(h.sent_at,h.updated_at)>now()-make_interval(days=>p_cooldown_days) or (coalesce(h.sent_at,h.updated_at) at time zone 'Asia/Phnom_Penh')::date>=v_day-1) then return null; end if;
  if p_caption_id is not null and exists(select 1 from public.telegram_promotion_v2_caption_history h where h.language=p_language and h.caption_id=p_caption_id and (h.status in ('ready','sending') or coalesce(h.sent_at,h.updated_at)>=now()-interval '7 days')) then return null; end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if not exists(select 1 from public.stories s join public.episodes e on e.story_id=s.id join public.shadow_reader_visible_stories_v1 v on v.id=s.id join public.author_pages a on a.id=s.author_id and a.status='active' left join public.reader_presence r on r.user_id=a.user_id cross join lateral public.smart_ad_episode_summaries_v1(array[s.id]) x where s.id=(v_item->>'storyId')::uuid and e.id=(v_item->>'episodeId')::uuid and x.first_episode_id=e.id and public.telegram_promotion_language_v1(s.story_language)=p_language and s.status='published' and s.deleted_at is null and s.is_adult is not true and e.status='published' and e.deleted_at is null and e.is_adult is not true and (e.scheduled_at is null or e.scheduled_at<=now()) and coalesce(s.admin_visibility_status,'active') in ('','active') and coalesce(s.ranking_visibility_status,'visible')='visible' and coalesce(a.ranking_visibility_status,'visible')='visible' and (s.is_shadow_exclusive is not true or s.exclusive_status='approved') and nullif(trim(s.cover_url),'') is not null and x.published_episode_count>=5 and (lower(s.story_status)='completed' or (r.last_activity_at between now()-public.telegram_promotion_v2_active_window(s.story_type::text) and now() and x.last_episode_published_at between now()-public.telegram_promotion_v2_active_window(s.story_type::text) and now())) and (p_topic not in ('completed','short') or lower(s.story_status)='completed') and (p_topic<>'short' or lower(coalesce(s.story_type,'novel')) in ('short','short_story','short_novel') or (lower(coalesce(s.story_type,'novel')) in ('novel','manga') and x.published_episode_count between 5 and 9))) then return null; end if;
  end loop;
  v_first:=p_items->0;
  insert into public.telegram_promotion_queue(language,job_key,kind,story_id,episode_id,author_id,payload,due_at,expires_at)
  select p_language,'slot:'||p_slot,p_post_type,s.id,(v_first->>'episodeId')::uuid,s.author_id,p_payload,p_due_at,p_expires_at from public.stories s where s.id=(v_first->>'storyId')::uuid returning id into v_id;
  insert into public.telegram_promotion_v2_message_meta(queue_id,post_type,topic,caption_id) values(v_id,p_post_type,p_topic,p_caption_id);
  if p_post_type='group' then
    for v_item in select value from jsonb_array_elements(p_items) loop
      v_position:=v_position+1;
      insert into public.telegram_promotion_v2_group_stories(queue_id,story_id,episode_id,position) values(v_id,(v_item->>'storyId')::uuid,(v_item->>'episodeId')::uuid,v_position);
    end loop;
  end if;
  return v_id;
end;
$$;

revoke all on function public.telegram_promotion_v2_enqueue_optional(text,text,text,text,text,jsonb,jsonb,timestamptz,timestamptz,integer) from public,anon,authenticated;
grant execute on function public.telegram_promotion_v2_enqueue_optional(text,text,text,text,text,jsonb,jsonb,timestamptz,timestamptz,integer) to service_role;

do $$
begin
  if public.telegram_promotion_v2_active_window('Manga')<>interval '90 days' or public.telegram_promotion_v2_active_window('novel')<>interval '30 days' or public.telegram_promotion_v2_active_window('chat_story')<>interval '30 days' or public.telegram_promotion_v2_active_window(null)<>interval '30 days' then raise exception 'PROMOTION_ACTIVE_WINDOW_TEST_FAILED';end if;
end;
$$;

commit;
