begin;

create index if not exists author_auto_post_connections_list_v1 on public.social_media_connections(owner_id,platform) where owner_type='author' and status<>'revoked';

create or replace function public.author_auto_post_admin_list_v1(p_search text default '',p_platform text default null,p_status text default 'all',p_page integer default 1,p_summary boolean default false)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb; summary jsonb; week_key date:=date_trunc('week',now() at time zone 'Asia/Phnom_Penh')::date; q text:=lower(trim(coalesce(p_search,'')));
begin
 if char_length(q)>128 or p_page is null or p_page not between 1 and 100000 or p_summary is null or (p_platform is not null and p_platform not in ('telegram','facebook','instagram','tiktok','threads')) or p_status is null or p_status not in ('all','running','paused','suspended','attention') then return jsonb_build_object('state','invalid'); end if;
 with matched as materialized (
  select a.id,a.page_name,a.page_username,a.avatar_url,case when s.suspended_at is not null and (s.suspended_until is null or s.suspended_until>now()) then 'suspended' when s.enabled and sys.enabled and exists(select 1 from public.social_media_connections c where c.owner_type='author' and c.owner_id=a.id::text and c.status='connected' and not c.author_paused and not c.author_admin_paused and c.platform=any(sys.enabled_platforms) and (c.token_expires_at is null or c.token_expires_at>now())) then 'running' else 'paused' end as status,
  exists(select 1 from public.social_media_connections c where c.owner_type='author' and c.owner_id=a.id::text and c.status<>'revoked' and (c.status='reauth_required' or c.token_expires_at<=now())) as attention
  from public.author_pages a left join public.author_auto_post_settings s on s.author_id=a.id cross join public.author_auto_post_system sys
  where sys.id=true and (exists(select 1 from public.social_media_connections c where c.owner_type='author' and c.owner_id=a.id::text and c.status<>'revoked') or s.suspended_at is not null)
  and (q='' or strpos(lower(coalesce(a.page_name,'')),q)>0 or strpos(lower(coalesce(a.page_username,'')),ltrim(q,'@'))>0 and ltrim(q,'@')<>'' or a.user_id::text=q or a.id::text=q)
  and (p_platform is null or exists(select 1 from public.social_media_connections c where c.owner_type='author' and c.owner_id=a.id::text and c.platform=p_platform and c.status<>'revoked'))
 ), filtered as materialized (select * from matched where p_status='all' or status=p_status or (p_status='attention' and attention)), page as (
  select * from filtered order by lower(coalesce(page_name,'')),id limit 10 offset ((p_page-1)::bigint*10)
 ), items as (
  select p.*,coalesce(w.used,0) as weekly_used,coalesce(w.reserved,0) as weekly_reserved,coalesce(b.available,0) as purchased_available,
   coalesce((select jsonb_agg(jsonb_build_object('platform',c.platform,'status',c.status,'paused',c.author_paused or c.author_admin_paused,'expired',coalesce(c.token_expires_at<=now(),false)) order by c.platform) from public.social_media_connections c where c.owner_type='author' and c.owner_id=p.id::text and c.status<>'revoked'),'[]'::jsonb) as connections
  from page p left join public.author_auto_post_weekly_usage w on w.author_id=p.id and w.week_start=week_key left join public.author_auto_post_credit_balances b on b.author_id=p.id
 ) select jsonb_build_object('state','ok','page',p_page,'page_size',10,'total',(select count(*) from filtered),'items',coalesce((select jsonb_agg(to_jsonb(i) order by lower(coalesce(i.page_name,'')),i.id) from items i),'[]'::jsonb)) into result;
 if p_summary then
  with connections as materialized (select owner_id,platform,status,author_paused,author_admin_paused,token_expires_at from public.social_media_connections where owner_type='author' and status<>'revoked'), counts as (select platform,count(*) as total from connections group by platform)
  select jsonb_build_object('connected_authors',(select count(distinct owner_id) from connections),'active_connections',(select count(*) from connections where status='connected' and not author_paused and not author_admin_paused and (token_expires_at is null or token_expires_at>now())),'connection_errors',(select count(*) from connections where status='reauth_required' or token_expires_at<=now()),'platforms',coalesce((select jsonb_object_agg(platform,total) from counts),'{}'::jsonb),'suspended_authors',(select count(*) from public.author_auto_post_settings where suspended_at is not null and (suspended_until is null or suspended_until>now())),'weekly_posts',(select coalesce(sum(used),0) from public.author_auto_post_weekly_usage where week_start=week_key)+(select count(*) from public.author_auto_post_credit_ledger where operation='charge' and credit_source='purchased' and created_at>=week_key::timestamp at time zone 'Asia/Phnom_Penh'),'weekly_diamonds',(select coalesce(sum(diamonds_spent),0) from public.author_auto_post_credit_ledger where operation='purchase' and created_at>=week_key::timestamp at time zone 'Asia/Phnom_Penh')) into summary;
  result:=result||jsonb_build_object('summary',summary);
 end if;
 return result;
end;
$$;

create or replace function public.author_auto_post_admin_detail_v1(p_author uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
select coalesce((select jsonb_build_object('state','ok','author',jsonb_build_object('id',a.id,'user_id',a.user_id,'page_name',a.page_name,'page_username',a.page_username,'avatar_url',a.avatar_url),'settings',to_jsonb(s),'credits',jsonb_build_object('available',coalesce(b.available,0),'reserved',coalesce(b.reserved,0),'weekly_used',coalesce(w.used,0),'weekly_reserved',coalesce(w.reserved,0)),'connections',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'platform',c.platform,'external_id',c.external_id,'display_name',c.display_name,'status',c.status,'author_paused',c.author_paused,'author_admin_paused',c.author_admin_paused,'token_expires_at',c.token_expires_at,'created_at',c.created_at,'updated_at',c.updated_at) order by c.platform,c.updated_at desc) from public.social_media_connections c where c.owner_type='author' and c.owner_id=a.id::text and c.status<>'revoked'),'[]'::jsonb)) from public.author_pages a left join public.author_auto_post_settings s on s.author_id=a.id left join public.author_auto_post_credit_balances b on b.author_id=a.id left join public.author_auto_post_weekly_usage w on w.author_id=a.id and w.week_start=date_trunc('week',now() at time zone 'Asia/Phnom_Penh')::date where a.id=p_author),jsonb_build_object('state','not_found'));
$$;

create or replace function public.author_auto_post_admin_history_v1(p_author uuid default null,p_kind text default 'posts',p_page integer default 1,p_status text default 'all')
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare rows jsonb; total bigint; off bigint;
begin
 if p_page is null or p_page not between 1 and 100000 or p_kind is null or p_kind not in ('posts','credits','actions') or p_status is null or p_status not in ('all','queued','publishing','published','partial','failed','cancelled','needs_review') or (p_kind<>'posts' and p_status<>'all') then return jsonb_build_object('state','invalid'); end if;
 off:=(p_page-1)::bigint*10;
 if p_kind='posts' then
  select count(*) into total from public.author_auto_post_groups g where (p_author is null or g.author_id=p_author) and (p_status='all' or g.status=p_status);
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc),'[]'::jsonb) into rows from (select g.id,g.author_id,g.story_id,g.episode_id,s.title as story_title,s.cover_url,e.title as episode_title,g.content_percent,g.status,g.credit_source,g.credit_state,g.scheduled_at,g.created_at,g.finished_at,coalesce((select jsonb_agg(jsonb_build_object('platform',d.platform,'status',d.status,'attempts',d.attempts,'external_post_id',d.external_post_id,'error_code',d.error_code) order by d.platform) from public.author_auto_post_deliveries d where d.group_id=g.id),'[]'::jsonb) as deliveries from public.author_auto_post_groups g left join public.stories s on s.id=g.story_id left join public.episodes e on e.id=g.episode_id where (p_author is null or g.author_id=p_author) and (p_status='all' or g.status=p_status) order by g.created_at desc,g.id desc limit 10 offset off) x;
 elsif p_kind='credits' then
  select count(*) into total from public.author_auto_post_credit_ledger l where p_author is null or l.author_id=p_author;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc),'[]'::jsonb) into rows from (select id,author_id,operation,credit_delta,diamonds_spent,group_id,credit_source,created_at from public.author_auto_post_credit_ledger where p_author is null or author_id=p_author order by created_at desc,id desc limit 10 offset off) x;
 else
  select count(*) into total from public.author_auto_post_admin_actions l where p_author is null or l.author_id=p_author;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc),'[]'::jsonb) into rows from (select id,author_id,admin_id,action,reason,details,created_at from public.author_auto_post_admin_actions where p_author is null or author_id=p_author order by created_at desc,id desc limit 10 offset off) x;
 end if;
 return jsonb_build_object('state','ok','page',p_page,'page_size',10,'total',total,'items',rows);
end;
$$;
revoke all on function public.author_auto_post_admin_list_v1(text,text,text,integer,boolean),public.author_auto_post_admin_detail_v1(uuid),public.author_auto_post_admin_history_v1(uuid,text,integer,text) from public,anon,authenticated;
grant execute on function public.author_auto_post_admin_list_v1(text,text,text,integer,boolean),public.author_auto_post_admin_detail_v1(uuid),public.author_auto_post_admin_history_v1(uuid,text,integer,text) to service_role;
commit;
