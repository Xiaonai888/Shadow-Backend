-- Add author display name and an eligible related story link to existing character SEO.
-- Apply after the updated static-stock consumer is deployed. No new table, scheduler,
-- public RPC, media grant or public bucket. Existing queue remains revision-fenced.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$
begin
 if to_regprocedure('public.author_character_seo_snapshot_v1(text,uuid)') is null
 or to_regprocedure('public.author_character_seo_mark_v1(text[])') is null
 or to_regclass('public.author_character_seo_dirty_shards') is null
 or not exists(select 1 from pg_trigger where tgrelid='public.stories'::regclass and tgname='author_character_seo_story_change' and tgenabled in ('O','A'))
 or not exists(select 1 from pg_trigger where tgrelid='public.author_pages'::regclass and tgname='author_character_seo_author_change' and tgenabled in ('O','A'))
 or not exists(select 1 from pg_trigger where tgrelid='public.author_registered_characters'::regclass and tgname='author_character_seo_change' and tgenabled in ('O','A')) then
   raise exception 'CHARACTER_SEO_PREVIEW_PREREQUISITES_MISSING';
 end if;
 if exists(select 1 from (values ('author_pages','page_name'),('author_pages','admin_status'),('author_pages','user_id'),('users','is_active'),('stories','admin_visibility_status'),('stories','ranking_visibility_status'),('stories','is_adult'),('stories','is_shadow_exclusive'),('stories','exclusive_status'),('stories','user_id')) r(t,c)
 where not exists(select 1 from information_schema.columns x where x.table_schema='public' and x.table_name=r.t and x.column_name=r.c)) then
   raise exception 'CHARACTER_SEO_PREVIEW_SOURCE_COLUMNS_MISSING';
 end if;
end $$;

-- Stable, bounded shard snapshot; no private media or raw payload is returned.
create or replace function public.author_character_seo_snapshot_v1(p_shard text,p_lease uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 with job as (
  select shard,revision from public.author_character_seo_dirty_shards
  where shard=p_shard and lease_token=p_lease and lease_until>now() and revision>published_revision
 ), eligible as (
  select c.id,left(btrim(c.payload->>'name'),100) as name,
   nullif(left(btrim(a.page_name::text),100),'') as author,
   nullif(left(btrim(s.title),200),'') as story,
   case when nullif(btrim(s.title),'') is not null then s.id end as story_id
  from job j join public.author_registered_characters c on left(c.id::text,2)=j.shard
  join public.author_pages a on a.id::text=c.author_id and a.status='active' and coalesce(a.admin_status,'active')='active'
  join public.users au on au.id=a.user_id and au.is_active is true
  left join public.stories s on s.id::text=c.related_story_id and s.author_id::text=c.author_id
    and s.status='published' and s.deleted_at is null and s.admin_visibility_status='active'
    and coalesce(s.ranking_visibility_status,'visible')='visible' and s.is_adult is false
    and (s.is_shadow_exclusive is false or (s.is_shadow_exclusive is true and s.exclusive_status='approved'))
    and (s.user_id is null or s.user_id=a.user_id)
  where c.deleted_at is null and c.payload->>'visibility'='public'
    and nullif(btrim(c.payload->>'name'),'') is not null
    and c.payload->>'name' !~ U&'[\0001-\001F\007F-\009F\202A-\202E\2066-\2069]'
  order by c.id limit 10001
 ), aggregate_rows as (
  select count(*) as n,coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',id,'name',name,'story',story,'author',author,'story_id',story_id)) order by id),'[]'::jsonb) items from eligible
 ) select coalesce((select case when a.n>10000 then jsonb_build_object('ok',false,'code','CHARACTER_SEO_SHARD_OVERFLOW')
  else jsonb_build_object('ok',true,'shard',j.shard,'revision',j.revision::text,'items',a.items) end from job j cross join aggregate_rows a),jsonb_build_object('ok',false,'code','CHARACTER_SEO_LEASE_INVALID'));
$$;
revoke all on function public.author_character_seo_snapshot_v1(text,uuid) from public,anon,authenticated;
grant execute on function public.author_character_seo_snapshot_v1(text,uuid) to service_role;

-- Reuse existing triggers and queue. No view/count/like updates are captured.
create or replace function public.author_character_seo_story_trigger_v1()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_ids text[]; v_shards text[];
begin
 if tg_op='UPDATE' then
  if (old.id,old.title,old.status,old.deleted_at,old.author_id,old.user_id,old.admin_visibility_status,old.ranking_visibility_status,old.is_adult,old.is_shadow_exclusive,old.exclusive_status)
  is not distinct from (new.id,new.title,new.status,new.deleted_at,new.author_id,new.user_id,new.admin_visibility_status,new.ranking_visibility_status,new.is_adult,new.is_shadow_exclusive,new.exclusive_status) then return null; end if;
  v_ids:=array[old.id::text,new.id::text];
 elsif tg_op='DELETE' then v_ids:=array[old.id::text]; else v_ids:=array[new.id::text]; end if;
 select array_agg(distinct left(c.id::text,2)) into v_shards from public.author_registered_characters c
 where c.related_story_id=any(v_ids) and c.deleted_at is null and c.payload->>'visibility'='public';
 perform public.author_character_seo_mark_v1(v_shards); return null;
end $$;
create or replace function public.author_character_seo_author_trigger_v1()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_ids text[]; v_shards text[];
begin
 if tg_op='UPDATE' then
  if (old.id,old.status,old.admin_status,old.page_name,old.user_id) is not distinct from (new.id,new.status,new.admin_status,new.page_name,new.user_id) then return null; end if;
  v_ids:=array[old.id::text,new.id::text];
 elsif tg_op='DELETE' then v_ids:=array[old.id::text]; else v_ids:=array[new.id::text]; end if;
 select array_agg(distinct left(c.id::text,2)) into v_shards from public.author_registered_characters c
 where c.author_id=any(v_ids) and c.deleted_at is null and c.payload->>'visibility'='public';
 perform public.author_character_seo_mark_v1(v_shards); return null;
end $$;
-- Only account activation changes need the additional capture, not normal user activity.
create or replace function public.author_character_seo_user_status_trigger_v1()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_shards text[];
begin
 if old.is_active is not distinct from new.is_active then return null; end if;
 select array_agg(distinct left(c.id::text,2)) into v_shards
 from public.author_pages a join public.author_registered_characters c on c.author_id=a.id::text
 where a.user_id=new.id and c.deleted_at is null and c.payload->>'visibility'='public';
 perform public.author_character_seo_mark_v1(v_shards); return null;
end $$;
revoke all on function public.author_character_seo_story_trigger_v1(),public.author_character_seo_author_trigger_v1(),public.author_character_seo_user_status_trigger_v1() from public,anon,authenticated,service_role;
drop trigger author_character_seo_story_change on public.stories;
create trigger author_character_seo_story_change after insert or update of id,title,status,deleted_at,author_id,user_id,admin_visibility_status,ranking_visibility_status,is_adult,is_shadow_exclusive,exclusive_status or delete on public.stories for each row execute function public.author_character_seo_story_trigger_v1();
drop trigger author_character_seo_author_change on public.author_pages;
create trigger author_character_seo_author_change after insert or update of id,status,admin_status,page_name,user_id or delete on public.author_pages for each row execute function public.author_character_seo_author_trigger_v1();
drop trigger if exists author_character_seo_user_status_change on public.users;
create trigger author_character_seo_user_status_change after update of is_active on public.users for each row execute function public.author_character_seo_user_status_trigger_v1();

-- One-time requeue of existing shard keys only (at most 256); publisher uses its old
-- four-shard batch limit. Avoid scanning all characters or running a new recurring job.
-- Existing queue seed must have been applied before this migration.
select public.author_character_seo_mark_v1(array(select shard from public.author_character_seo_dirty_shards order by shard));
commit;
