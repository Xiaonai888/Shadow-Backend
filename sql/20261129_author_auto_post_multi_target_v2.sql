begin;

lock table public.author_auto_post_groups in share row exclusive mode;
lock table public.author_auto_post_deliveries in access exclusive mode;
do $$
begin
 if exists(select 1 from public.author_auto_post_groups where status='publishing') then raise exception 'AUTHOR_AUTO_POST_STOP_WORKER_BEFORE_MIGRATION'; end if;
end;
$$;

drop index if exists public.author_social_one_platform_v1;
create unique index if not exists author_social_one_non_facebook_v2 on public.social_media_connections(owner_id,platform) where owner_type='author' and platform<>'facebook' and status<>'revoked';
alter table public.author_auto_post_deliveries drop constraint if exists author_auto_post_deliveries_pkey;
alter table public.author_auto_post_deliveries add primary key(group_id,connection_id);

create or replace function public.author_auto_post_connection_cap_v2()
returns trigger language plpgsql security invoker set search_path='' as $$
declare a uuid; premium boolean; cap integer; total integer;
begin
 if new.owner_type<>'author' or new.status='revoked' then return new; end if;
 if tg_op='UPDATE' then
  if old.owner_type=new.owner_type and old.owner_id=new.owner_id and old.platform=new.platform and old.external_id=new.external_id and old.status<>'revoked' then return new; end if;
 end if;
 a:=new.owner_id::uuid;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||a::text,0));
 if not exists(select 1 from public.author_pages where id=a and status='active') then raise exception 'AUTHOR_AUTO_POST_AUTHOR_INVALID'; end if;
 select coalesce(m.premium_expires_at>clock_timestamp(),false),s.premium_facebook_limit into premium,cap from public.author_auto_post_system s left join public.author_auto_post_memberships m on m.author_id=a where s.id=true;
 if not found then raise exception 'AUTHOR_AUTO_POST_SYSTEM_MISSING'; end if;
 if not premium and new.platform<>'facebook' then raise exception 'AUTHOR_AUTO_POST_PREMIUM_REQUIRED'; end if;
 cap:=case when new.platform='facebook' and premium then cap else 1 end;
 select count(*) into total from public.social_media_connections c where c.owner_type='author' and c.owner_id=new.owner_id and c.platform=new.platform and c.status<>'revoked' and c.id<>new.id;
 if total>=cap then raise exception 'AUTHOR_AUTO_POST_CONNECTION_LIMIT'; end if;
 return new;
end;
$$;
drop trigger if exists author_auto_post_connection_cap_v2 on public.social_media_connections;
create trigger author_auto_post_connection_cap_v2 before insert or update of owner_type,owner_id,platform,external_id,status on public.social_media_connections for each row execute function public.author_auto_post_connection_cap_v2();
create or replace function public.author_auto_post_enqueue_v2(p_author uuid,p_story uuid,p_episode uuid,p_mode text,p_slot timestamptz)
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
 select array_agg(c.id order by c.platform,c.id) into targets from public.social_media_connections c
 join public.author_auto_post_entitled_connections_v1(p_author) ent on ent.connection_id=c.id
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
 return jsonb_build_object('state','queued','group_id',group_key,'target_count',cardinality(targets),'platform_count',(select count(distinct c.platform) from public.social_media_connections c where c.id=any(targets)),'credit_source',credit_kind);
end;
$$;

create or replace function public.author_auto_post_claim_v2()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare g public.author_auto_post_groups%rowtype; payload jsonb; targets jsonb; picked_author uuid; picked_id uuid; claim_key uuid;
begin
 select id,author_id into picked_id,picked_author from public.author_auto_post_groups where status='queued' and scheduled_at<=now() order by scheduled_at,id limit 1;
 if not found then return jsonb_build_object('state','idle'); end if;
 if not pg_try_advisory_xact_lock(hashtextextended('author_auto_post:'||picked_author::text,0)) then return jsonb_build_object('state','busy'); end if;
 select * into g from public.author_auto_post_groups where id=picked_id and status='queued' for update skip locked;
 if not found then return jsonb_build_object('state','busy'); end if;
 if not exists(select 1 from public.author_auto_post_system where id=true and enabled) or not exists(select 1 from public.author_auto_post_settings where author_id=g.author_id and updated_at=g.settings_revision) or not public.author_auto_post_eligible_v1(g.author_id,g.story_id,g.episode_id,g.posting_mode,g.scheduled_at) then
  update public.author_auto_post_deliveries set status='cancelled',error_code='AUTHOR_AUTO_POST_CONTEXT_CHANGED',updated_at=clock_timestamp() where group_id=g.id and status='queued';
  perform public.author_auto_post_settle_v1(g.id);
  return jsonb_build_object('state','cancelled','group_id',g.id);
 end if;
 update public.author_auto_post_deliveries d set status='cancelled',error_code='AUTHOR_AUTO_POST_CONNECTION_UNAVAILABLE',updated_at=clock_timestamp()
 where d.group_id=g.id and d.status='queued' and not exists(select 1 from public.social_media_connections c cross join public.author_auto_post_system sys where sys.id=true and c.id=d.connection_id and exists(select 1 from public.author_auto_post_entitled_connections_v1(g.author_id) ent where ent.connection_id=c.id) and c.owner_type='author' and c.owner_id=g.author_id::text and c.platform=d.platform and c.platform=any(sys.enabled_platforms) and c.status='connected' and not c.author_paused and not c.author_admin_paused and c.token_ciphertext is not null and (c.token_expires_at is null or c.token_expires_at>now()));
 select jsonb_agg(jsonb_build_object('platform',d.platform,'connection_id',c.id,'external_id',c.external_id,'token_ciphertext',c.token_ciphertext,'connection_revision',c.updated_at) order by d.platform,c.id) into targets
 from public.author_auto_post_deliveries d join public.social_media_connections c on c.id=d.connection_id and c.owner_type='author' and c.owner_id=g.author_id::text and c.platform=d.platform where d.group_id=g.id and d.status='queued';
 if targets is null then
  perform public.author_auto_post_settle_v1(g.id);
  return jsonb_build_object('state','cancelled','group_id',g.id);
 end if;
 select jsonb_build_object('story',jsonb_build_object('id',s.id,'title',s.title,'story_type',s.story_type,'story_language',s.story_language,'cover_url',s.cover_url),
 'episode',jsonb_build_object('id',e.id,'title',e.title,'episode_number',e.episode_number,'content',case when lower(coalesce(s.story_type,'novel'))<>'manga' and octet_length(e.content::text)<=1000000 then to_jsonb(e.content) else null end)) into payload
 from public.stories s join public.episodes e on e.story_id=s.id where s.id=g.story_id and e.id=g.episode_id and s.author_id=g.author_id;
 if payload is null then
  update public.author_auto_post_deliveries set status='cancelled',error_code='AUTHOR_AUTO_POST_CONTENT_UNAVAILABLE',updated_at=clock_timestamp() where group_id=g.id and status='queued';
  perform public.author_auto_post_settle_v1(g.id);
  return jsonb_build_object('state','cancelled','group_id',g.id);
 end if;
 claim_key:=gen_random_uuid();
 update public.author_auto_post_groups set status='publishing',claim_id=claim_key,claimed_at=clock_timestamp() where id=g.id;
 update public.author_auto_post_deliveries set status='publishing',attempts=attempts+1,updated_at=clock_timestamp() where group_id=g.id and status='queued';
 return jsonb_build_object('state','claimed','group',to_jsonb(g)||jsonb_build_object('claim_id',claim_key,'status','publishing'),'content',payload,'targets',targets);
end;
$$;

create or replace function public.author_auto_post_finish_v2(p_group uuid,p_claim uuid,p_results jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare g public.author_auto_post_groups%rowtype; final_state text; expected int; picked_author uuid;
begin
 if p_group is null or p_claim is null or p_results is null or jsonb_typeof(p_results)<>'array' then return jsonb_build_object('state','invalid'); end if;
 if jsonb_array_length(p_results) not between 1 and 9 then return jsonb_build_object('state','invalid'); end if;
 select author_id into picked_author from public.author_auto_post_groups where id=p_group;
 if not found then return jsonb_build_object('state','claim_lost'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||picked_author::text,0));
 select * into g from public.author_auto_post_groups where id=p_group and claim_id=p_claim for update;
 if not found then return jsonb_build_object('state','claim_lost'); end if;
 if g.status<>'publishing' then return jsonb_build_object('state','already_finished','group_status',g.status); end if;
 if exists(select 1 from jsonb_array_elements(p_results) x where jsonb_typeof(x)<>'object') then return jsonb_build_object('state','invalid'); end if;
 if exists(select 1 from jsonb_to_recordset(p_results) x(connection_id uuid,platform text,status text,external_post_id text,error_code text)
 where connection_id is null or platform is null or platform not in ('telegram','facebook','instagram','tiktok','threads') or status is null or status not in ('published','failed','cancelled','needs_review')
 or (status='published' and (external_post_id is null or char_length(external_post_id) not between 1 and 300 or error_code is not null))
 or (status<>'published' and (external_post_id is not null or error_code is null or error_code !~ '^[A-Z0-9_]{1,100}$'))) then return jsonb_build_object('state','invalid'); end if;
 select count(*) into expected from public.author_auto_post_deliveries where group_id=g.id and status='publishing';
 if expected<>jsonb_array_length(p_results) or expected<>(select count(distinct x.connection_id) from jsonb_to_recordset(p_results) x(connection_id uuid,platform text)) or exists(select 1 from jsonb_to_recordset(p_results) x(connection_id uuid,platform text) where not exists(select 1 from public.author_auto_post_deliveries d where d.group_id=g.id and d.status='publishing' and d.connection_id=x.connection_id and d.platform=x.platform)) then return jsonb_build_object('state','invalid'); end if;
 update public.author_auto_post_deliveries d set status=x.status,external_post_id=x.external_post_id,error_code=x.error_code,updated_at=clock_timestamp() from jsonb_to_recordset(p_results) x(connection_id uuid,platform text,status text,external_post_id text,error_code text) where d.group_id=g.id and d.connection_id=x.connection_id and d.platform=x.platform and d.status='publishing';
 final_state:=public.author_auto_post_settle_v1(g.id);
 return jsonb_build_object('state','ok','group_status',final_state);
end;
$$;

create or replace function public.author_auto_post_dispatch_guard_v2(p_group uuid,p_claim uuid,p_targets jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare g public.author_auto_post_groups%rowtype; allowed jsonb;
begin
 if p_group is null or p_claim is null or p_targets is null or jsonb_typeof(p_targets)<>'array' then return jsonb_build_object('state','invalid'); end if;
 if jsonb_array_length(p_targets) not between 1 and 2 then return jsonb_build_object('state','invalid'); end if;
 select * into g from public.author_auto_post_groups where id=p_group and claim_id=p_claim and status='publishing' and claimed_at>clock_timestamp()-interval '25 minutes';
 if not found then return jsonb_build_object('state','stale','connection_ids','[]'::jsonb); end if;
 if not exists(select 1 from public.author_auto_post_settings where author_id=g.author_id and updated_at=g.settings_revision) or not public.author_auto_post_eligible_v1(g.author_id,g.story_id,g.episode_id,g.posting_mode,g.scheduled_at) then return jsonb_build_object('state','stale','connection_ids','[]'::jsonb); end if;
 select coalesce(jsonb_agg(d.connection_id order by d.platform,d.connection_id),'[]'::jsonb) into allowed
 from public.author_auto_post_deliveries d
 join public.social_media_connections c on c.id=d.connection_id and c.owner_type='author' and c.owner_id=g.author_id::text and c.platform=d.platform
 join public.author_auto_post_system sys on sys.id=true and sys.enabled and c.platform=any(sys.enabled_platforms)
 where d.group_id=g.id and d.status='publishing' and exists(select 1 from public.author_auto_post_entitled_connections_v1(g.author_id) ent where ent.connection_id=d.connection_id) and c.status='connected' and not c.author_paused and not c.author_admin_paused and c.token_ciphertext is not null and (c.token_expires_at is null or c.token_expires_at>now())
 and exists(select 1 from jsonb_to_recordset(p_targets) x(platform text,connection_id uuid,connection_revision timestamptz) where x.platform=d.platform and x.connection_id=c.id and x.connection_revision=c.updated_at);
 return jsonb_build_object('state','ok','connection_ids',allowed);
end;
$$;
revoke all on function public.author_auto_post_enqueue_v2(uuid,uuid,uuid,text,timestamptz),public.author_auto_post_claim_v2(),public.author_auto_post_finish_v2(uuid,uuid,jsonb),public.author_auto_post_dispatch_guard_v2(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.author_auto_post_enqueue_v2(uuid,uuid,uuid,text,timestamptz),public.author_auto_post_claim_v2(),public.author_auto_post_finish_v2(uuid,uuid,jsonb),public.author_auto_post_dispatch_guard_v2(uuid,uuid,jsonb) to service_role;
revoke all on function public.author_auto_post_enqueue_v1(uuid,uuid,uuid,text,timestamptz),public.author_auto_post_claim_v1(),public.author_auto_post_finish_v1(uuid,uuid,jsonb),public.author_auto_post_dispatch_guard_v1(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.author_auto_post_connection_cap_v2() from public,anon,authenticated;
commit;
