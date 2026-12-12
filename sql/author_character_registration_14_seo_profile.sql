-- Additive opt-in profile projection. Deploy the new reader/publisher code first.
-- No existing character is opted in. No full scan, new scheduler, public RPC or public bucket.
-- The separate owner consent flow must be installed before enabling public profile delivery.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$
begin
 if to_regclass('public.author_character_media') is null
 or to_regclass('public.author_character_seo_dirty_shards') is null
 or to_regprocedure('public.author_character_seo_snapshot_v1(text,uuid)') is null
 or to_regprocedure('public.author_character_seo_mark_v1(text[])') is null
 or not exists(select 1 from pg_trigger where tgrelid='public.author_registered_characters'::regclass and tgname='author_character_seo_change' and tgenabled in ('O','A'))
 or not exists(select 1 from pg_trigger where tgrelid='public.users'::regclass and tgname='author_character_seo_user_status_change' and tgenabled in ('O','A')) then
   raise exception 'CHARACTER_SEO_PROFILE_PREREQUISITES_MISSING';
 end if;
 if exists(select 1 from (values ('character_id'),('author_id'),('kind'),('state'),('url'),('object_key'),('bytes')) r(c)
 where not exists(select 1 from information_schema.columns x where x.table_schema='public' and x.table_name='author_character_media' and x.column_name=r.c)) then
   raise exception 'CHARACTER_SEO_PROFILE_MEDIA_COLUMNS_MISSING';
 end if;
 if has_table_privilege('anon','public.author_registered_characters','UPDATE')
 or has_table_privilege('authenticated','public.author_registered_characters','UPDATE') then
   raise exception 'CHARACTER_SEO_PROFILE_DIRECT_WRITE_DENIED';
 end if;
end $$;
-- Consent is tied to a particular immutable object, not to every future profile image.
alter table public.author_registered_characters add column if not exists seo_public_profile_key text;

-- Existing registration/edit RPC does not write this column. Switching to private,
-- deleting, changing owners or replacing the image automatically clears consent.
create or replace function public.author_character_seo_clear_profile_consent_v1()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.deleted_at is not null or new.payload->>'visibility' is distinct from 'public'
 or old.author_id is distinct from new.author_id
 or old.payload->>'profile_url' is distinct from new.payload->>'profile_url' then
   new.seo_public_profile_key:=null;
 end if;
 return new;
end $$;
revoke all on function public.author_character_seo_clear_profile_consent_v1() from public,anon,authenticated,service_role;
drop trigger if exists author_character_seo_clear_profile_consent on public.author_registered_characters;
create trigger author_character_seo_clear_profile_consent before update of payload,deleted_at,author_id,seo_public_profile_key on public.author_registered_characters
 for each row execute function public.author_character_seo_clear_profile_consent_v1();

-- Extend the existing deferred queue trigger; no view/count/gallery-only updates.
create or replace function public.author_character_seo_character_trigger_v1()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare old_public boolean:=false; new_public boolean:=false; v_id uuid;
begin
 if tg_op<>'INSERT' then old_public:=coalesce(old.deleted_at is null and old.payload->>'visibility'='public',false); end if;
 if tg_op<>'DELETE' then new_public:=coalesce(new.deleted_at is null and new.payload->>'visibility'='public',false); end if;
 if not old_public and not new_public then return null; end if;
 if tg_op='UPDATE' and old_public=new_public and old.author_id is not distinct from new.author_id
 and old.related_story_id is not distinct from new.related_story_id
 and old.payload->>'name' is not distinct from new.payload->>'name'
 and old.seo_public_profile_key is not distinct from new.seo_public_profile_key then return null; end if;
 if tg_op='DELETE' then v_id:=old.id; else v_id:=new.id; end if;
 perform public.author_character_seo_mark_v1(array[left(v_id::text,2)]);
 return null;
end $$;
revoke all on function public.author_character_seo_character_trigger_v1() from public,anon,authenticated,service_role;

-- Capture attachment removal/change even if a media repair occurs outside character CRUD.
-- Only opted-in profile records can dirty a shard; galleries and staged uploads do not.
create or replace function public.author_character_seo_profile_media_trigger_v1()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare old_id uuid; new_id uuid; old_key text; new_key text; shards text[];
begin
 if tg_op='UPDATE' then
  if (old.character_id,old.kind,old.state,old.object_key,old.author_id,old.url,old.bytes) is not distinct from
     (new.character_id,new.kind,new.state,new.object_key,new.author_id,new.url,new.bytes) then return null; end if;
 end if;
 if tg_op<>'INSERT' then
  if old.kind='profile' and old.state='attached' then old_id:=old.character_id; old_key:=old.object_key; end if;
 end if;
 if tg_op<>'DELETE' then
  if new.kind='profile' and new.state='attached' then new_id:=new.character_id; new_key:=new.object_key; end if;
 end if;
 if old_id is null and new_id is null then return null; end if;
 select array_agg(distinct left(c.id::text,2)) into shards from public.author_registered_characters c
 where c.deleted_at is null and c.payload->>'visibility'='public'
 and ((c.id=old_id and c.seo_public_profile_key=old_key) or (c.id=new_id and c.seo_public_profile_key=new_key));
 if shards is not null then perform public.author_character_seo_mark_v1(shards); end if;
 return null;
end $$;
revoke all on function public.author_character_seo_profile_media_trigger_v1() from public,anon,authenticated,service_role;
drop trigger if exists author_character_seo_profile_media_change on public.author_character_media;
create trigger author_character_seo_profile_media_change after insert or update of character_id,kind,state,object_key,author_id,url,bytes or delete on public.author_character_media
 for each row execute function public.author_character_seo_profile_media_trigger_v1();

-- The private publisher snapshot never returns raw profile URLs or gallery keys.
-- The internal key is only included when the exact opted-in, attached private object matches.
create or replace function public.author_character_seo_snapshot_v1(p_shard text,p_lease uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 with job as (
  select shard,revision from public.author_character_seo_dirty_shards
  where shard=p_shard and lease_token=p_lease and lease_until>now() and revision>published_revision
 ), eligible as (
  select c.id,left(btrim(c.payload->>'name'),100) as name,
   nullif(left(btrim(a.page_name::text),100),'') as author,
   nullif(left(btrim(s.title),200),'') as story,
   case when nullif(btrim(s.title),'') is not null then s.id end as story_id,
   case when c.seo_public_profile_key is not null
     and c.seo_public_profile_key ~ '^author-characters/profile/[a-zA-Z0-9_-]{1,128}/[0-9]{10,17}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$'
     and split_part(c.seo_public_profile_key,'/',3)=c.author_id
     and c.payload->>'profile_url'='https://character-media.invalid/'||c.seo_public_profile_key
     and exists(select 1 from public.author_character_media m where m.object_key=c.seo_public_profile_key
       and m.character_id=c.id and m.author_id=c.author_id and m.kind='profile' and m.state='attached'
       and m.url=c.payload->>'profile_url' and m.bytes between 16 and 204800)
     then c.seo_public_profile_key end as profile_key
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
  select count(*) as n,coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',id,'name',name,'story',story,'author',author,'story_id',story_id,'profile_key',profile_key)) order by id),'[]'::jsonb) items from eligible
 ) select coalesce((select case when a.n>10000 then jsonb_build_object('ok',false,'code','CHARACTER_SEO_SHARD_OVERFLOW')
  else jsonb_build_object('ok',true,'shard',j.shard,'revision',j.revision::text,'items',a.items) end from job j cross join aggregate_rows a),jsonb_build_object('ok',false,'code','CHARACTER_SEO_LEASE_INVALID'));
$$;
revoke all on function public.author_character_seo_snapshot_v1(text,uuid) from public,anon,authenticated;
grant execute on function public.author_character_seo_snapshot_v1(text,uuid) to service_role;

-- No existing rows are opted in or requeued by this migration.
commit;
