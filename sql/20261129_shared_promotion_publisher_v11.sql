begin;

alter table public.social_media_jobs add column if not exists shared_source_queue_id uuid;
alter table public.shared_promotion_dispatch_targets add column if not exists skip_reason text check(skip_reason is null or skip_reason in ('account_unavailable','unsupported_topic','ineligible','duplicate'));
alter table public.social_media_jobs drop constraint if exists social_media_jobs_shared_v11_check;
alter table public.social_media_jobs add constraint social_media_jobs_shared_v11_check check (
  shared_source_queue_id is null or (owner_type='admin' and owner_id='shadow' and rule_id is null and rule_revision is null and language is not null and language in ('km','en','zh','ko','ja') and post_kind is not null and post_kind in ('update','solo','group') and source_topic is not null and content_mode='short')
);
drop index if exists public.social_media_jobs_legacy_episode_v2_idx;
create unique index social_media_jobs_legacy_episode_v2_idx on public.social_media_jobs(connection_id,episode_id) where rule_revision is null and shared_source_queue_id is null;
create unique index if not exists social_media_jobs_shared_source_v11_idx on public.social_media_jobs(connection_id,shared_source_queue_id) where shared_source_queue_id is not null;
create index if not exists social_media_jobs_shared_work_v11_idx on public.social_media_jobs(status,scheduled_at,id) where shared_source_queue_id is not null and status in ('queued','publishing');

create or replace function public.shared_promotion_content_valid_v11(p_source uuid)
returns boolean language sql stable security invoker set search_path='' as $$
select exists(
  select 1 from public.shared_promotion_selections x
  join public.telegram_promotion_queue q on q.id=x.source_queue_id
  where x.source_queue_id=p_source and x.expires_at>now() and q.status<>'cancelled'
  and not exists(
    select 1 from jsonb_to_recordset(x.items) i("storyId" uuid,"episodeId" uuid)
    left join public.stories s on s.id=i."storyId"
    left join public.episodes e on e.id=i."episodeId" and e.story_id=s.id
    left join public.author_pages a on a.id=s.author_id
    where not coalesce((s.id is not null and e.id is not null and a.id is not null
      and exists(select 1 from public.shadow_reader_visible_stories_v1 v where v.id=s.id)
      and not public.social_promotion_story_blocked_v6(s.id)
      and s.status='published' and s.deleted_at is null and s.is_adult is false
      and e.status='published' and e.deleted_at is null and e.is_adult is false
      and coalesce(s.admin_visibility_status,'active') in ('','active') and coalesce(s.ranking_visibility_status,'visible')='visible'
      and (s.is_shadow_exclusive is not true or s.exclusive_status='approved') and a.status='active' and coalesce(a.ranking_visibility_status,'visible')='visible'
      and nullif(trim(s.cover_url),'') is not null and coalesce(e.first_published_at,e.published_at)<=now()
      and (e.published_at is null or e.published_at<=now()) and (e.scheduled_at is null or e.scheduled_at<=now())
      and public.social_promotion_language_v6(s.story_language)=x.language),false)
  )
);
$$;

create or replace function public.shared_promotion_link_next_v11()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare d public.shared_promotion_dispatch_targets%rowtype; s public.shared_promotion_selections%rowtype; c public.social_media_connections%rowtype; job uuid; topic_value text; t timestamptz:=clock_timestamp(); reason text;
begin
  select a.* into d from public.shared_promotion_dispatch_targets a join public.shared_promotion_selections x on x.source_queue_id=a.source_queue_id
  where a.status='pending' and x.expires_at>t order by a.created_at,a.source_queue_id,a.connection_id limit 1;
  if not found then return jsonb_build_object('state','idle'); end if;
  select * into c from public.social_media_connections where id=d.connection_id for update;
  select * into d from public.shared_promotion_dispatch_targets where source_queue_id=d.source_queue_id and connection_id=d.connection_id and status='pending' for update skip locked;
  if not found then return jsonb_build_object('state','idle'); end if;
  select * into s from public.shared_promotion_selections where source_queue_id=d.source_queue_id;
  topic_value:=case when s.post_kind='update' then 'update' when s.post_kind='solo' then coalesce(s.topic,'solo') else s.topic end;
  if s.expires_at<=t or d.language is distinct from s.language or c.owner_type is distinct from 'admin' or c.owner_id is distinct from 'shadow' or c.promotion_language is distinct from s.language or c.platform is distinct from d.platform or c.status is distinct from 'connected' or c.token_ciphertext is null or (c.token_expires_at is not null and c.token_expires_at<=t) or not exists(select 1 from public.social_media_bot_assignments a where a.connection_id=d.connection_id and a.owner_type='admin' and a.owner_id='shadow' and a.bot_key='promotion' and a.created_at<=s.selected_at) then reason:='account_unavailable';
  elsif topic_value is null or topic_value not in ('solo','update','gl','bl','romance','fantasy','comedy','trending','hidden','completed','short','new','night') or (s.post_kind='group' and (s.caption_id is null or char_length(s.caption_id)>160 or topic_value='solo')) then reason:='unsupported_topic';
  elsif not public.shared_promotion_content_valid_v11(s.source_queue_id) then reason:='ineligible';
  elsif exists(select 1 from public.social_media_jobs j left join public.social_media_job_items i on i.job_id=j.id
    where j.connection_id=d.connection_id and j.owner_type='admin' and j.owner_id='shadow' and j.status in ('queued','publishing','published','needs_review')
      and (j.shared_source_queue_id=s.source_queue_id or (coalesce(i.episode_id::text,j.episode_id) in (select a->>'episodeId' from jsonb_array_elements(s.items) a)
      and (j.status in ('queued','publishing','needs_review') or (s.post_kind='update' and (j.post_kind='update' or j.shared_source_queue_id is null and j.rule_revision is null)))))) then reason:='duplicate';
  end if;
  if reason is not null then
    update public.shared_promotion_dispatch_targets set status='skipped',skip_reason=reason where source_queue_id=d.source_queue_id and connection_id=d.connection_id;
    return jsonb_build_object('state','skipped','reason',reason);
  end if;
  begin
    insert into public.social_media_jobs(owner_type,owner_id,connection_id,rule_id,story_id,episode_id,content_mode,scheduled_at,language,post_kind,source_topic,caption_id,shared_source_queue_id)
      values('admin','shadow',d.connection_id,null,s.items->0->>'storyId',s.items->0->>'episodeId','short',s.source_due_at,s.language,s.post_kind,topic_value,s.caption_id,s.source_queue_id) returning id into job;
    insert into public.social_media_job_items(job_id,position,story_id,episode_id)
      select job,o::smallint,(v->>'storyId')::uuid,(v->>'episodeId')::uuid from jsonb_array_elements(s.items) with ordinality as a(v,o);
    update public.shared_promotion_dispatch_targets set status='linked',social_job_id=job where source_queue_id=d.source_queue_id and connection_id=d.connection_id;
  exception when check_violation then
    if sqlerrm<>'SOCIAL_EXCEPTION_BLOCKED' then raise; end if;
    update public.shared_promotion_dispatch_targets set status='skipped',skip_reason='ineligible' where source_queue_id=d.source_queue_id and connection_id=d.connection_id;
    return jsonb_build_object('state','skipped','reason','ineligible');
  end;
  return jsonb_build_object('state','linked','jobId',job);
end;
$$;

create or replace function public.shared_promotion_claim_v11()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare j public.social_media_jobs%rowtype; t timestamptz:=clock_timestamp();
begin
  if not pg_try_advisory_xact_lock(721104,33007) then return null; end if;
  with stale as (select id from public.social_media_jobs where owner_type='admin' and owner_id='shadow' and (shared_source_queue_id is not null or rule_revision is not null) and status='publishing' and coalesce(started_at,created_at)<t-interval '15 minutes' order by started_at,id limit 20 for update skip locked)
  update public.social_media_jobs a set status='needs_review',finished_at=t,error_code='SOCIAL_SHARED_STALE_CLAIM',worker_claim_id=null from stale where a.id=stale.id;
  if exists(select 1 from public.social_media_jobs where owner_type='admin' and owner_id='shadow' and (shared_source_queue_id is not null or rule_revision is not null) and status='publishing') then return null; end if;
  with expired as (select a.id from public.social_media_jobs a left join public.shared_promotion_selections s on s.source_queue_id=a.shared_source_queue_id where a.shared_source_queue_id is not null and a.status='queued' and (s.source_queue_id is null or s.expires_at<=t) order by a.scheduled_at,a.id limit 50 for update of a skip locked)
  update public.social_media_jobs a set status='cancelled',finished_at=t,error_code='SOCIAL_SHARED_SOURCE_EXPIRED' from expired where a.id=expired.id;
  select a.* into j from public.social_media_jobs a join public.shared_promotion_selections s on s.source_queue_id=a.shared_source_queue_id where a.status='queued' and a.owner_type='admin' and a.owner_id='shadow' and a.scheduled_at<=t and s.expires_at>t order by case when a.post_kind='update' then 0 else 1 end,a.scheduled_at,a.id limit 1 for update of a skip locked;
  if not found then return null; end if;
  update public.social_media_jobs set status='publishing',started_at=t,worker_claim_id=gen_random_uuid() where id=j.id returning * into j;
  return jsonb_build_object('job',to_jsonb(j),'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.position) from public.social_media_job_items i where i.job_id=j.id),'[]'::jsonb));
end;
$$;

create or replace function public.shared_promotion_context_v11(p_job uuid,p_claim uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('connection',jsonb_build_object('id',c.id,'owner_type',c.owner_type,'owner_id',c.owner_id,'platform',c.platform,'external_id',c.external_id,'token_ciphertext',c.token_ciphertext,'token_expires_at',c.token_expires_at))
from public.social_media_jobs j join public.shared_promotion_selections s on s.source_queue_id=j.shared_source_queue_id
join public.shared_promotion_dispatch_targets d on d.source_queue_id=s.source_queue_id and d.connection_id=j.connection_id and d.social_job_id=j.id and d.status='linked'
join public.social_media_connections c on c.id=j.connection_id
where j.id=p_job and j.worker_claim_id=p_claim and j.status='publishing' and j.owner_type='admin' and j.owner_id='shadow' and j.started_at>=now()-interval '15 minutes'
  and c.owner_type='admin' and c.owner_id='shadow' and c.platform=d.platform and c.promotion_language=j.language and j.language=s.language and c.status='connected' and c.token_ciphertext is not null and (c.token_expires_at is null or c.token_expires_at>now())
  and exists(select 1 from public.social_media_bot_assignments a where a.connection_id=c.id and a.owner_type='admin' and a.owner_id='shadow' and a.bot_key='promotion' and a.created_at<=s.selected_at)
  and public.shared_promotion_content_valid_v11(s.source_queue_id)
  and j.post_kind=s.post_kind and j.caption_id is not distinct from s.caption_id
  and (select jsonb_agg(jsonb_build_object('storyId',i.story_id,'episodeId',i.episode_id) order by i.position) from public.social_media_job_items i where i.job_id=j.id)=s.items;
$$;

create or replace function public.shared_promotion_finish_v11(p_job uuid,p_claim uuid,p_status text,p_post_id text default null,p_error_code text default null)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if p_status is null or p_status not in ('published','failed','needs_review','cancelled') or (p_status='published' and (p_post_id is null or p_post_id !~ '^[0-9]{1,40}(_[0-9]{1,40})?$' or p_error_code is not null)) or (p_status<>'published' and (p_post_id is not null or p_error_code is null or p_error_code !~ '^[A-Z0-9_]{1,100}$')) then return false; end if;
  update public.social_media_jobs set status=p_status,external_post_id=p_post_id,error_code=p_error_code,finished_at=clock_timestamp(),worker_claim_id=null where id=p_job and worker_claim_id=p_claim and status='publishing' and owner_type='admin' and owner_id='shadow' and shared_source_queue_id is not null;
  return found;
end;
$$;

revoke all on function public.shared_promotion_content_valid_v11(uuid),public.shared_promotion_link_next_v11(),public.shared_promotion_claim_v11(),public.shared_promotion_context_v11(uuid,uuid),public.shared_promotion_finish_v11(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.shared_promotion_content_valid_v11(uuid),public.shared_promotion_link_next_v11(),public.shared_promotion_claim_v11(),public.shared_promotion_context_v11(uuid,uuid),public.shared_promotion_finish_v11(uuid,uuid,text,text,text) to service_role;
commit;
