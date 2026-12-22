-- Character profile relationships (separate from Character Structure maps).
-- Apply in Supabase SQL Editor BEFORE deploying the v5 backend.
-- Additive and rerunnable: no data backfill, no existing payload or RPC removal.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

do $preflight$
begin
  if to_regclass('public.author_registered_characters') is null
     or to_regclass('public.author_character_quotas') is null
     or to_regprocedure('public.author_character_action_v4(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text,boolean,text,boolean,timestamptz)') is null
     or not exists (
       select 1 from pg_proc
       where oid=to_regprocedure('public.author_character_action_v4(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text,boolean,text,boolean,timestamptz)')
         and proargnames[1:14]=array['p_user_id','p_action','p_id','p_request_id','p_payload','p_search','p_page','p_limit','p_related_story_set','p_related_story_id','p_story_title_set','p_story_title','p_seo_profile_consent','p_seo_expected_updated_at']
     )
  then raise exception 'PROFILE_RELATIONSHIP_PREREQUISITES_MISSING'; end if;
end
$preflight$;

create table if not exists public.author_character_profile_relationships (
  author_id text not null,
  source_character_id uuid not null references public.author_registered_characters(id) on delete cascade,
  id uuid not null,
  target_character_id uuid references public.author_registered_characters(id) on delete cascade,
  target_name text not null check(char_length(btrim(target_name)) between 1 and 200),
  relationship_type text not null check(char_length(btrim(relationship_type)) between 1 and 100),
  description text not null default '' check(char_length(description)<=1000),
  reverse_type text check(reverse_type is null or char_length(btrim(reverse_type)) between 1 and 100),
  position integer not null check(position between 0 and 999),
  primary key(source_character_id,id),
  check(target_character_id is null or target_character_id<>source_character_id),
  check(reverse_type is null or target_character_id is not null)
);
create index if not exists acpr_owner_source_order_idx
  on public.author_character_profile_relationships(author_id,source_character_id,position,id);
create index if not exists acpr_owner_target_idx
  on public.author_character_profile_relationships(author_id,target_character_id,source_character_id,id)
  where target_character_id is not null;
create unique index if not exists acpr_registered_pair_type_idx
  on public.author_character_profile_relationships(source_character_id,target_character_id,lower(normalize(relationship_type,NFKC)))
  where target_character_id is not null;
create unique index if not exists acpr_manual_pair_type_idx
  on public.author_character_profile_relationships(source_character_id,lower(normalize(target_name,NFKC)),lower(normalize(relationship_type,NFKC)))
  where target_character_id is null;

alter table public.author_character_profile_relationships enable row level security;
revoke all on public.author_character_profile_relationships from public,anon,authenticated;
grant select,insert,update,delete on public.author_character_profile_relationships to service_role;

-- Owner-only projection. Only requested character's relationships are loaded,
-- never on each list card. Incoming (reverse) rows are derived, not duplicated.
create or replace function public.author_character_profile_relationships_read_v1(
  p_user_id text,p_id uuid
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $read$
declare
  v_author text; v_result jsonb;
begin
  select a.id::text into strict v_author from public.author_pages a
    where a.user_id::text=p_user_id and a.status='active';
  select jsonb_build_object(
    'ok',true,'character_id',c.id,'updated_at',c.updated_at,
    'profile_relationships',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',r.id,'target_character_id',r.target_character_id,
        'target_name',coalesce(nullif(t.payload->>'name',''),r.target_name),
        'relationship_type',r.relationship_type,'description',r.description,'reverse_type',r.reverse_type
      ) order by r.position,r.id)
      from public.author_character_profile_relationships r
      left join public.author_registered_characters t
        on t.id=r.target_character_id and t.author_id=v_author and t.deleted_at is null
      where r.author_id=v_author and r.source_character_id=c.id
        and (r.target_character_id is null or t.id is not null)
    ),'[]'::jsonb),
    'incoming_relationships',coalesce((
      select jsonb_agg(q.item order by q.source_id,q.edge_id) from (
        select jsonb_build_object(
          'id',r.id,'source_character_id',s.id,
          'source_name',coalesce(s.payload->>'name',''),
          'relationship_type',r.reverse_type
        ) item,s.id source_id,r.id edge_id
        from public.author_character_profile_relationships r
        join public.author_registered_characters s
          on s.id=r.source_character_id and s.author_id=v_author and s.deleted_at is null
        where r.author_id=v_author and r.target_character_id=c.id and r.reverse_type is not null
        order by s.id,r.id limit 1000
      ) q
    ),'[]'::jsonb),
    'incoming_count',(
      select count(*) from public.author_character_profile_relationships r
      join public.author_registered_characters s
        on s.id=r.source_character_id and s.author_id=v_author and s.deleted_at is null
      where r.author_id=v_author and r.target_character_id=c.id and r.reverse_type is not null
    )
  ) into v_result
  from public.author_registered_characters c
  where c.id=p_id and c.author_id=v_author and c.deleted_at is null;
  if not found then raise exception 'CHARACTER_NOT_FOUND'; end if;
  return v_result;
exception
  when no_data_found then raise exception 'CHARACTER_AUTHOR_REQUIRED';
  when too_many_rows then raise exception 'CHARACTER_ACCOUNT_CONFLICT';
end
$read$;
revoke all on function public.author_character_profile_relationships_read_v1(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.author_character_profile_relationships_read_v1(text,uuid) to service_role;

-- Keep all existing character/SEO/media/story/quota rules in v4.
-- This wrapper takes the same author-quota lock and commits profile links in the
-- same transaction as the character. Explicit [] clears only the outbound list;
-- omitted data is a compatibility no-op.
create or replace function public.author_character_action_v5(
  p_user_id text,p_action text,p_id uuid default null,p_request_id uuid default null,
  p_payload jsonb default null,p_search text default '',p_page integer default 1,p_limit integer default 20,
  p_related_story_set boolean default false,p_related_story_id text default null,
  p_story_title_set boolean default false,p_story_title text default null,
  p_seo_profile_consent boolean default null,p_seo_expected_updated_at timestamptz default null,
  p_profile_relationships jsonb default null,p_profile_relationships_expected_updated_at timestamptz default null
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $v5$
declare
  v_author text; v_existing uuid; v_updated timestamptz; v_source uuid; v_result jsonb;
  v_uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if p_action is null or p_action not in ('list','create','update','delete') then raise exception 'CHARACTER_INVALID_ACTION'; end if;
  if p_profile_relationships is not null then
    if p_action not in ('create','update') or jsonb_typeof(p_profile_relationships) is distinct from 'array'
      then raise exception 'PROFILE_RELATIONSHIP_INVALID_PAYLOAD'; end if;
    if jsonb_array_length(p_profile_relationships)>1000 then raise exception 'PROFILE_RELATIONSHIP_LIMIT'; end if;
    if exists (
      select 1 from jsonb_array_elements(p_profile_relationships) x(item)
      where jsonb_typeof(item) is distinct from 'object'
        or jsonb_typeof(item->'id') is distinct from 'string'
        or not coalesce((item->>'id') ~* v_uuid_re,false)
        or coalesce(jsonb_typeof(item->'target_character_id'),'missing') not in ('null','string')
        or (item->>'target_character_id' is not null and not ((item->>'target_character_id') ~* v_uuid_re))
        or jsonb_typeof(item->'target_name') is distinct from 'string'
        or char_length(btrim(item->>'target_name')) not between 1 and 200
        or jsonb_typeof(item->'relationship_type') is distinct from 'string'
        or char_length(btrim(item->>'relationship_type')) not between 1 and 100
        or jsonb_typeof(item->'description') is distinct from 'string'
        or char_length(item->>'description')>1000
        or coalesce(jsonb_typeof(item->'reverse_type'),'missing') not in ('null','string')
        or (item->>'reverse_type' is not null and (item->>'target_character_id' is null or char_length(btrim(item->>'reverse_type')) not between 1 and 100))
    ) then raise exception 'PROFILE_RELATIONSHIP_INVALID_PAYLOAD'; end if;
    -- Same lock order as v4/v3/v1 prevents another owner write from changing
    -- target ownership/version between validation and the atomic replacement.
    select a.id::text into strict v_author from public.author_pages a
      where a.user_id::text=p_user_id and a.status='active';
    insert into public.author_character_quotas(author_id) values(v_author) on conflict do nothing;
    perform 1 from public.author_character_quotas where author_id=v_author for update;
    if p_action='create' then
      select c.id into v_existing from public.author_registered_characters c
        where c.author_id=v_author and c.create_request_id=p_request_id;
    else
      select c.updated_at into v_updated from public.author_registered_characters c
        where c.id=p_id and c.author_id=v_author and c.deleted_at is null for update;
      if not found then raise exception 'CHARACTER_NOT_FOUND'; end if;
      if p_profile_relationships_expected_updated_at is null
        or v_updated is distinct from p_profile_relationships_expected_updated_at
        then raise exception 'PROFILE_RELATIONSHIP_STALE'; end if;
    end if;
  end if;

  v_result:=public.author_character_action_v4(
    p_user_id=>p_user_id,p_action=>p_action,p_id=>p_id,p_request_id=>p_request_id,
    p_payload=>p_payload,p_search=>p_search,p_page=>p_page,p_limit=>p_limit,
    p_related_story_set=>p_related_story_set,p_related_story_id=>p_related_story_id,
    p_story_title_set=>p_story_title_set,p_story_title=>p_story_title,
    p_seo_profile_consent=>p_seo_profile_consent,p_seo_expected_updated_at=>p_seo_expected_updated_at
  );
  if v_result->>'ok' is distinct from 'true' then return v_result; end if;

  if p_action='list' then
    -- Capability only, no relationship details on the paginated card list.
    return jsonb_set(v_result,'{quota}',coalesce(v_result->'quota','{}'::jsonb)||jsonb_build_object('profile_relationships_enabled',true));
  end if;
  if p_action='delete' then
    select a.id::text into strict v_author from public.author_pages a
      where a.user_id::text=p_user_id and a.status='active';
    -- The v4 delete is owner-checked; remove only its structured edges.
    -- Legacy relationship text on other characters is never modified.
    delete from public.author_character_profile_relationships r where r.author_id=v_author
      and (r.source_character_id=p_id or r.target_character_id=p_id);
    return v_result;
  end if;

  -- Legacy callers and idempotent create replays cannot overwrite saved links.
  if p_profile_relationships is null or v_existing is not null then return v_result; end if;
  v_source:=(v_result->'character'->>'id')::uuid;
  if not exists(select 1 from public.author_registered_characters c where c.id=v_source and c.author_id=v_author and c.deleted_at is null)
    then raise exception 'CHARACTER_NOT_FOUND'; end if;

  if exists (
    select 1 from jsonb_array_elements(p_profile_relationships) x(item)
    where item->>'target_character_id' is not null and (
      (item->>'target_character_id')::uuid=v_source or not exists (
        select 1 from public.author_registered_characters t
        where t.id=(item->>'target_character_id')::uuid and t.author_id=v_author and t.deleted_at is null
      )
    )
  ) then raise exception 'PROFILE_RELATIONSHIP_INVALID_TARGET'; end if;

  -- A failed INSERT raises and rolls back both this replacement and the v4 save.
  begin
    delete from public.author_character_profile_relationships r
      where r.author_id=v_author and r.source_character_id=v_source;
    insert into public.author_character_profile_relationships(
      author_id,source_character_id,id,target_character_id,target_name,relationship_type,description,reverse_type,position
    )
    select v_author,v_source,(x.item->>'id')::uuid,(x.item->>'target_character_id')::uuid,
      btrim(x.item->>'target_name'),btrim(x.item->>'relationship_type'),
      x.item->>'description',btrim(x.item->>'reverse_type'),(x.ord-1)::integer
    from jsonb_array_elements(p_profile_relationships) with ordinality x(item,ord);
  exception
    when unique_violation then raise exception 'PROFILE_RELATIONSHIP_DUPLICATE';
  end;
  return v_result;
exception
  when no_data_found then raise exception 'CHARACTER_AUTHOR_REQUIRED';
  when too_many_rows then raise exception 'CHARACTER_ACCOUNT_CONFLICT';
end
$v5$;
revoke all on function public.author_character_action_v5(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text,boolean,text,boolean,timestamptz,jsonb,timestamptz) from public,anon,authenticated,service_role;
grant execute on function public.author_character_action_v5(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text,boolean,text,boolean,timestamptz,jsonb,timestamptz) to service_role;

-- Sanity check before commit: migration cannot advertise a missing/private RPC.
do $verify$
begin
  if not has_function_privilege('service_role','public.author_character_action_v5(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text,boolean,text,boolean,timestamptz,jsonb,timestamptz)','EXECUTE')
     or has_function_privilege('anon','public.author_character_action_v5(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text,boolean,text,boolean,timestamptz,jsonb,timestamptz)','EXECUTE')
     or has_function_privilege('authenticated','public.author_character_profile_relationships_read_v1(text,uuid)','EXECUTE')
     or has_table_privilege('anon','public.author_character_profile_relationships','SELECT')
     or has_table_privilege('authenticated','public.author_character_profile_relationships','SELECT')
  then raise exception 'PROFILE_RELATIONSHIP_PERMISSIONS_INVALID'; end if;
end
$verify$;
-- Refresh the PostgREST function signature cache after the transaction commits.
notify pgrst, 'reload schema';
commit;
