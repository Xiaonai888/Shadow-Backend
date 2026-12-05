-- Additive, after migrations 01-08. No polling or external calls from triggers.
-- SEO only: public character name and optional eligible story title; no image or biography.
-- Do not enable SEO until the publisher and authenticated detail routes are deployed.
begin;
create table if not exists public.author_character_seo_dirty_shards (
 shard text primary key check(shard ~ '^[0-9a-f]{2}$'),
 revision bigint not null default 1 check(revision>0),
 published_revision bigint not null default 0 check(published_revision>=0 and published_revision<=revision),
 lease_token uuid,
 lease_until timestamptz,
 retry_after timestamptz not null default now(),
 attempts integer not null default 0 check(attempts>=0),
 changed_at timestamptz not null default now(),
 check((lease_token is null)=(lease_until is null))
);
alter table public.author_character_seo_dirty_shards enable row level security;
revoke all on public.author_character_seo_dirty_shards from public,anon,authenticated;
grant select,insert,update on public.author_character_seo_dirty_shards to service_role;

create or replace function public.author_character_seo_mark_v1(p_shards text[])
returns void language sql security definer set search_path=public,pg_temp as $$
 insert into public.author_character_seo_dirty_shards as q(shard)
 select distinct s from unnest(coalesce(p_shards,array[]::text[])) s where s ~ '^[0-9a-f]{2}$' order by s
 on conflict(shard) do update set revision=q.revision+1,changed_at=now(),retry_after=now(),attempts=0;
$$;
-- Trigger only for SEO-relevant changes. Private-to-private changes are ignored.
create or replace function public.author_character_seo_character_trigger_v1()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare old_public boolean:=false; new_public boolean:=false; v_id uuid;
begin
 if tg_op<>'INSERT' then old_public:=coalesce(old.deleted_at is null and old.payload->>'visibility'='public',false); end if;
 if tg_op<>'DELETE' then new_public:=coalesce(new.deleted_at is null and new.payload->>'visibility'='public',false); end if;
 if not old_public and not new_public then return null; end if;
 if tg_op='UPDATE' and old_public=new_public and old.author_id is not distinct from new.author_id
   and old.related_story_id is not distinct from new.related_story_id
   and old.payload->>'name' is not distinct from new.payload->>'name' then return null; end if;
 if tg_op='DELETE' then v_id:=old.id; else v_id:=new.id; end if;
 perform public.author_character_seo_mark_v1(array[left(v_id::text,2)]);
 return null;
end $$;
-- Deferred: registration v2 calls v1 and then sets the story link in one transaction.
drop trigger if exists author_character_seo_change on public.author_registered_characters;
create constraint trigger author_character_seo_change after insert or update or delete on public.author_registered_characters
 deferrable initially deferred for each row execute function public.author_character_seo_character_trigger_v1();

create or replace function public.author_character_seo_story_trigger_v1()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id text; v_shards text[];
begin
 if tg_op='UPDATE' and old.title is not distinct from new.title and old.status is not distinct from new.status
 and old.deleted_at is not distinct from new.deleted_at and old.author_id is not distinct from new.author_id then return null; end if;
 if tg_op='DELETE' then v_id:=old.id::text; else v_id:=new.id::text; end if;
 select array_agg(distinct left(c.id::text,2)) into v_shards from public.author_registered_characters c
 where c.related_story_id=v_id and c.deleted_at is null and c.payload->>'visibility'='public';
 perform public.author_character_seo_mark_v1(v_shards); return null;
end $$;
drop trigger if exists author_character_seo_story_change on public.stories;
create trigger author_character_seo_story_change after insert or update of title,status,deleted_at,author_id or delete on public.stories
 for each row execute function public.author_character_seo_story_trigger_v1();

create or replace function public.author_character_seo_author_trigger_v1()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id text; v_shards text[];
begin
 if tg_op='UPDATE' and old.status is not distinct from new.status then return null; end if;
 if tg_op='DELETE' then v_id:=old.id::text; else v_id:=new.id::text; end if;
 select array_agg(distinct left(c.id::text,2)) into v_shards from public.author_registered_characters c
 where c.author_id=v_id and c.deleted_at is null and c.payload->>'visibility'='public';
 perform public.author_character_seo_mark_v1(v_shards); return null;
end $$;
drop trigger if exists author_character_seo_author_change on public.author_pages;
create trigger author_character_seo_author_change after insert or update of status or delete on public.author_pages
 for each row execute function public.author_character_seo_author_trigger_v1();

-- Only dirty shards are claimed, max 4 per call, with a bounded lease.
create or replace function public.author_character_seo_claim_v1(p_limit integer default 4)
returns jsonb language sql security invoker set search_path=public,pg_temp as $$
 with picked as (
  select shard from public.author_character_seo_dirty_shards
  where revision>published_revision and retry_after<=now() and (lease_until is null or lease_until<=now())
  order by changed_at,shard limit least(4,greatest(1,coalesce(p_limit,4))) for update skip locked
 ), claimed as (
  update public.author_character_seo_dirty_shards q set lease_token=gen_random_uuid(),lease_until=now()+interval '5 minutes'
  from picked where q.shard=picked.shard returning q.shard,q.lease_token,q.revision
 ) select coalesce(jsonb_agg(jsonb_build_object('shard',shard,'lease_token',lease_token,'revision',revision::text) order by shard),'[]'::jsonb) from claimed;
$$;

-- Snapshot only the claimed shard. Revision and public records share a statement snapshot.
-- SEO is independent of image availability: no image fields or media queries are required.
create or replace function public.author_character_seo_snapshot_v1(p_shard text,p_lease uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 with job as (
  select shard,revision from public.author_character_seo_dirty_shards
  where shard=p_shard and lease_token=p_lease and lease_until>now() and revision>published_revision
 ), eligible as (
  select c.id, left(btrim(c.payload->>'name'),100) as name,
   left(btrim(s.title),200) as story
  from job j join public.author_registered_characters c on left(c.id::text,2)=j.shard
  join public.author_pages a on a.id::text=c.author_id and a.status='active'
  left join public.stories s on s.id::text=c.related_story_id and s.author_id::text=c.author_id and s.status='published' and s.deleted_at is null
  where c.deleted_at is null and c.payload->>'visibility'='public' and nullif(btrim(c.payload->>'name'),'') is not null
  order by c.id limit 10001
 ), aggregate_rows as (
  select count(*) as n,coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',id,'name',name,'story',nullif(story,''))) order by id),'[]'::jsonb) items from eligible
 ) select coalesce((select case when a.n>10000 then jsonb_build_object('ok',false,'code','CHARACTER_SEO_SHARD_OVERFLOW')
  else jsonb_build_object('ok',true,'shard',j.shard,'revision',j.revision::text,'items',a.items) end from job j cross join aggregate_rows a),jsonb_build_object('ok',false,'code','CHARACTER_SEO_LEASE_INVALID'));
$$;
-- Acknowledge ONLY after successful, revision-fenced R2 publication. Newer changes stay dirty.
create or replace function public.author_character_seo_finish_v1(p_shard text,p_lease uuid,p_revision bigint,p_success boolean)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
declare n integer;
begin
 if p_success is null or p_revision is null or p_revision<1 then return false; end if;
 update public.author_character_seo_dirty_shards q set
  published_revision=case when p_success then greatest(q.published_revision,p_revision) else q.published_revision end,
  attempts=case when p_success or q.revision>p_revision then 0 else least(q.attempts+1,10) end,
  retry_after=case when p_success or q.revision>p_revision then now() else now()+make_interval(secs=>least(900,15*(1<<least(q.attempts,6)))) end,
  lease_token=null,lease_until=null
 where q.shard=p_shard and q.lease_token=p_lease and q.lease_until>now() and p_revision<=q.revision;
 get diagnostics n=row_count; return n=1;
end $$;

-- One-time seed, safe on re-run. No recurring full scan.
insert into public.author_character_seo_dirty_shards(shard)
select distinct left(c.id::text,2) from public.author_registered_characters c
where c.deleted_at is null and c.payload->>'visibility'='public'
on conflict(shard) do nothing;
create index if not exists author_character_seo_shard_idx on public.author_registered_characters ((left(id::text,2)),id)
 where deleted_at is null and payload->>'visibility'='public';
revoke all on function public.author_character_seo_mark_v1(text[]),public.author_character_seo_character_trigger_v1(),public.author_character_seo_story_trigger_v1(),public.author_character_seo_author_trigger_v1(),public.author_character_seo_claim_v1(integer),public.author_character_seo_snapshot_v1(text,uuid),public.author_character_seo_finish_v1(text,uuid,bigint,boolean) from public,anon,authenticated;
grant execute on function public.author_character_seo_claim_v1(integer),public.author_character_seo_snapshot_v1(text,uuid),public.author_character_seo_finish_v1(text,uuid,bigint,boolean) to service_role;
commit;
