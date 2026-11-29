begin;

alter table public.social_media_connections add column if not exists author_paused boolean not null default false;
alter table public.social_media_connections add column if not exists author_admin_paused boolean not null default false;
create unique index if not exists author_social_one_platform_v1 on public.social_media_connections(owner_id,platform) where owner_type='author' and status<>'revoked';
alter table public.author_auto_post_groups add column if not exists claim_id uuid;
alter table public.author_auto_post_groups add column if not exists claimed_at timestamptz;
alter table public.author_auto_post_credit_ledger add column if not exists credit_source text check (credit_source in ('weekly','purchased'));
create index if not exists author_auto_post_stale_claim_v1 on public.author_auto_post_groups(claimed_at,id) where status='publishing';

create or replace function public.author_auto_post_eligible_v1(p_author uuid,p_story uuid,p_episode uuid,p_mode text,p_slot timestamptz)
returns boolean language sql stable security invoker set search_path='' as $$
select exists (
 select 1 from public.author_auto_post_settings cfg
 join public.author_pages a on a.id=cfg.author_id
 join public.stories s on s.author_id=a.id and s.id=p_story
 join public.episodes e on e.story_id=s.id and e.id=p_episode
 cross join lateral (select (e.is_free_published is true or e.id in (
  select f.id from public.episodes f where f.story_id=s.id and f.deleted_at is null and f.status='published' and (f.first_published_at is null or f.first_published_at<=now())
  order by f.first_published_at asc nulls first,coalesce(f.episode_number,0) asc,f.created_at asc nulls first,f.id limit 5
 )) as free_episode) access
 where a.id=p_author and a.status='active' and coalesce(a.ranking_visibility_status,'visible')='visible'
 and cfg.enabled and (cfg.suspended_at is null or cfg.suspended_until<=now())
 and p_mode in ('update','promotion') and cfg.posting_mode in (p_mode,'both')
 and (cfg.selection_mode='all' or s.id=any(cfg.story_ids))
 and (cfg.episode_filter='all' or (cfg.episode_filter='free' and access.free_episode) or (cfg.episode_filter='locked' and not access.free_episode))
 and (access.free_episode or cfg.content_percent<=30 or cfg.locked_content_confirmed)
 and s.status='published' and s.deleted_at is null and s.is_adult is false
 and e.status='published' and e.deleted_at is null and e.is_adult is false
 and coalesce(s.admin_visibility_status,'active') in ('','active') and coalesce(s.ranking_visibility_status,'visible')='visible'
 and (s.is_shadow_exclusive is not true or s.exclusive_status='approved')
 and exists(select 1 from public.shadow_reader_visible_stories_v1 v where v.id=s.id)
 and coalesce(e.first_published_at,e.published_at)<=now() and (e.published_at is null or e.published_at<=now()) and (e.scheduled_at is null or e.scheduled_at<=now())
 and (p_mode<>'update' or (coalesce(e.first_published_at,e.published_at) at time zone 'Asia/Phnom_Penh')::date=(p_slot at time zone 'Asia/Phnom_Penh')::date)
 and (not cfg.include_cover or nullif(trim(s.cover_url),'') is not null)
);
$$;

create or replace function public.author_auto_post_enqueue_v1(p_author uuid,p_story uuid,p_episode uuid,p_mode text,p_slot timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare cfg public.author_auto_post_settings%rowtype; sys public.author_auto_post_system%rowtype; week_key date; wk public.author_auto_post_weekly_usage%rowtype; credit_kind text; group_key uuid; dedupe text; targets uuid[];
begin
 if p_author is null or p_story is null or p_episode is null or p_mode is null or p_mode not in ('update','promotion') or p_slot is null or p_slot<now()-interval '1 day' or p_slot>now()+interval '1 day' then return jsonb_build_object('state','invalid'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||p_author::text,0));
 select * into sys from public.author_auto_post_system where id=true;
 select * into cfg from public.author_auto_post_settings where author_id=p_author;
 if not coalesce(sys.enabled,false) or not coalesce(cfg.enabled,false) then return jsonb_build_object('state','disabled'); end if;
 dedupe:='episode:'||p_episode::text;
 select id into group_key from public.author_auto_post_groups where author_id=p_author and dedupe_key=dedupe;
 if found then return jsonb_build_object('state','existing','group_id',group_key); end if;
 if not public.author_auto_post_eligible_v1(p_author,p_story,p_episode,p_mode,p_slot) then return jsonb_build_object('state','ineligible'); end if;
 select array_agg(c.id order by c.platform) into targets from public.social_media_connections c
 where c.owner_type='author' and c.owner_id=p_author::text and c.status='connected' and c.platform=any(sys.enabled_platforms)
 and not c.author_paused and not c.author_admin_paused and c.token_ciphertext is not null and (c.token_expires_at is null or c.token_expires_at>now());
 if coalesce(cardinality(targets),0)=0 then return jsonb_build_object('state','no_connections'); end if;
 week_key:=date_trunc('week',now() at time zone 'Asia/Phnom_Penh')::date;
 insert into public.author_auto_post_weekly_usage(author_id,week_start) values(p_author,week_key) on conflict do nothing;
 select * into wk from public.author_auto_post_weekly_usage where author_id=p_author and week_start=week_key for update;
 if wk.used::bigint+wk.reserved<sys.weekly_free_posts then
  update public.author_auto_post_weekly_usage set reserved=reserved+1 where author_id=p_author and week_start=week_key;
  credit_kind:='weekly';
 else
  update public.author_auto_post_credit_balances set available=available-1,reserved=reserved+1,updated_at=clock_timestamp() where author_id=p_author and available>0;
  if not found then return jsonb_build_object('state','no_credit'); end if;
  credit_kind:='purchased';
 end if;
 insert into public.author_auto_post_groups(author_id,story_id,episode_id,dedupe_key,posting_mode,content_percent,header_text,footer_text,include_cover,settings_revision,credit_source,week_start,scheduled_at)
 values(p_author,p_story,p_episode,dedupe,p_mode,cfg.content_percent,cfg.header_text,cfg.footer_text,cfg.include_cover,cfg.updated_at,credit_kind,week_key,p_slot) returning id into group_key;
 insert into public.author_auto_post_deliveries(group_id,author_id,platform,connection_id)
 select group_key,p_author,c.platform,c.id from public.social_media_connections c where c.id=any(targets) and c.owner_type='author' and c.owner_id=p_author::text;
 if not found then raise exception 'AUTHOR_AUTO_POST_TARGETS_CHANGED'; end if;
 return jsonb_build_object('state','queued','group_id',group_key,'platform_count',cardinality(targets),'credit_source',credit_kind);
end;
$$;

revoke all on function public.author_auto_post_eligible_v1(uuid,uuid,uuid,text,timestamptz),public.author_auto_post_enqueue_v1(uuid,uuid,uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.author_auto_post_eligible_v1(uuid,uuid,uuid,text,timestamptz),public.author_auto_post_enqueue_v1(uuid,uuid,uuid,text,timestamptz) to service_role;
commit;
