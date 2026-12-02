-- Character Registration / additive migration. Execute once in Supabase SQL Editor.
-- Existing tables are read only. Wallet purchase remains disabled until integrated.
begin;
create table if not exists public.author_character_quotas (
  author_id text primary key,
  unlocked_at timestamptz,
  purchased_slots integer not null default 0 check(purchased_slots >= 0 and purchased_slots <= 1000000)
);
create table if not exists public.author_registered_characters (
  id uuid primary key default gen_random_uuid(),
  author_id text not null references public.author_character_quotas(author_id),
  create_request_id uuid not null,
  payload jsonb not null check(jsonb_typeof(payload)='object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique(author_id,create_request_id)
);
create index if not exists author_registered_characters_active_idx on public.author_registered_characters(author_id, created_at desc, id) where deleted_at is null;
-- Finalize will register verified objects here, NOT arbitrary user URLs.
create table if not exists public.author_character_media (
  url text primary key check(url ~ '^https://[^[:space:]]+$'),
  author_id text not null,
  object_key text not null unique,
  kind text not null check(kind in ('profile','gallery')),
  bytes integer not null check(bytes between 16 and 512000 and (kind <> 'profile' or bytes <= 204800)),
  state text not null default 'staged' check(state in ('staged','attached','retired')),
  character_id uuid references public.author_registered_characters(id),
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  check((state='attached') = (character_id is not null))
);
create index if not exists author_character_media_cleanup_idx on public.author_character_media(state,created_at);
alter table public.author_character_quotas enable row level security;
alter table public.author_registered_characters enable row level security;
alter table public.author_character_media enable row level security;
revoke all on public.author_character_quotas, public.author_registered_characters, public.author_character_media from public, anon, authenticated;
grant select,insert,update,delete on public.author_character_quotas, public.author_registered_characters, public.author_character_media to service_role;

-- Single RPC serializes mutations and unlocks per author; no direct browser access.
create or replace function public.author_character_action_v1(
  p_user_id text, p_action text, p_id uuid default null, p_request_id uuid default null,
  p_payload jsonb default null, p_search text default '', p_page integer default 1, p_limit integer default 20
) returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  v_author text; v_followers integer; v_episodes integer; v_used integer; v_cap integer;
  v_quota public.author_character_quotas%rowtype; v_row public.author_registered_characters%rowtype;
  v_items jsonb; v_total integer; v_limit integer := least(20,greatest(1,coalesce(p_limit,20)));
  v_offset integer := (least(100000,greatest(1,coalesce(p_page,1)))-1)*v_limit;
  v_urls text[]; v_url text; v_kind text; v_media public.author_character_media%rowtype;
  v_field text; v_max integer; v_clean jsonb := '{}'::jsonb;
begin
  select id::text into v_author from public.author_pages where user_id::text=p_user_id and status='active';
  if v_author is null then raise exception 'CHARACTER_AUTHOR_REQUIRED'; end if;
  if p_action not in ('list','create','update','delete') then raise exception 'CHARACTER_INVALID_ACTION'; end if;
  insert into public.author_character_quotas(author_id) values(v_author) on conflict do nothing;
  select * into v_quota from public.author_character_quotas where author_id=v_author for update;
  select count(distinct follower_user_id)::integer into v_followers from public.author_page_follows
    where author_page_id::text=v_author and follower_user_id::text<>p_user_id;
  select coalesce(max(n),0)::integer into v_episodes from (
    select count(*) n from public.stories s join public.episodes e on e.story_id=s.id
      where s.author_id::text=v_author and s.status='published' and s.deleted_at is null
        and e.status='published' and e.deleted_at is null group by s.id
  ) counts;
  if v_quota.unlocked_at is null and v_followers>=10 and v_episodes>=20 then
    update public.author_character_quotas set unlocked_at=now() where author_id=v_author returning * into v_quota;
  end if;
  v_cap := (case when v_quota.unlocked_at is null then 10 else 100 end)+v_quota.purchased_slots;
  select count(*)::integer into v_used from public.author_registered_characters where author_id=v_author and deleted_at is null;
  if p_action='list' then
    select count(*)::integer into v_total from public.author_registered_characters c where c.author_id=v_author and c.deleted_at is null
      and strpos(lower(coalesce(c.payload->>'name','')||' '||coalesce(c.payload->>'nickname','')),lower(left(coalesce(p_search,''),100)))>0;
    select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id),'[]'::jsonb) into v_items from (
      select c.payload||jsonb_build_object('id',c.id,'created_at',c.created_at,'updated_at',c.updated_at) item,c.created_at,c.id
      from public.author_registered_characters c where c.author_id=v_author and c.deleted_at is null
      and strpos(lower(coalesce(c.payload->>'name','')||' '||coalesce(c.payload->>'nickname','')),lower(left(coalesce(p_search,''),100)))>0
      order by c.created_at desc,c.id offset v_offset limit v_limit
    ) q;
    return jsonb_build_object('ok',true,'items',v_items,'has_more',v_total>v_offset+v_limit,'quota',jsonb_build_object('limit',v_cap,'used',v_used,'followers',v_followers,'max_published_episodes',v_episodes,'unlocked',v_quota.unlocked_at is not null,'purchased_slots',v_quota.purchased_slots,'unit_price_cents',10,'purchase_enabled',false));
  end if;
  if p_action='create' then
    if p_request_id is null then raise exception 'CHARACTER_INVALID_REQUEST_ID'; end if;
    select * into v_row from public.author_registered_characters where author_id=v_author and create_request_id=p_request_id;
    if found then
      if v_row.deleted_at is not null then raise exception 'CHARACTER_NOT_FOUND'; end if;
      return jsonb_build_object('ok',true,'character',v_row.payload||jsonb_build_object('id',v_row.id));
    end if;
    if v_used>=v_cap then raise exception 'CHARACTER_QUOTA_FULL'; end if;
  else
    select * into v_row from public.author_registered_characters where author_id=v_author and id=p_id and deleted_at is null;
    if not found then
      if p_action='delete' and exists(select 1 from public.author_registered_characters where author_id=v_author and id=p_id and deleted_at is not null) then return jsonb_build_object('ok',true); end if;
      raise exception 'CHARACTER_NOT_FOUND';
    end if;
  end if;
  if p_action='delete' then
    update public.author_character_media set state='retired',character_id=null,retired_at=now() where character_id=v_row.id;
    update public.author_registered_characters set deleted_at=now(),updated_at=now(),payload='{}'::jsonb where id=v_row.id;
    return jsonb_build_object('ok',true);
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'CHARACTER_INVALID_PAYLOAD'; end if;
  for v_field,v_max in select * from (values ('name',100),('nickname',100),('gender',60),('age',60),('role',100),('birthday',60),('height',60),('occupation',120),('personality',300),('biography',3000),('relationships',1000),('private_notes',2000)) f(k,m) loop
    if p_payload ? v_field and jsonb_typeof(p_payload->v_field) is distinct from 'string' then raise exception 'CHARACTER_INVALID_PAYLOAD'; end if;
    if char_length(btrim(coalesce(p_payload->>v_field,'')))>v_max then raise exception 'CHARACTER_INVALID_PAYLOAD'; end if;
    v_clean:=v_clean||jsonb_build_object(v_field,btrim(coalesce(p_payload->>v_field,'')));
  end loop;
  if v_clean->>'name'='' or coalesce(p_payload->>'visibility','') not in ('private','public') or jsonb_typeof(p_payload->'profile_url') is distinct from 'string' or jsonb_typeof(p_payload->'gallery_urls') is distinct from 'array' then raise exception 'CHARACTER_INVALID_PAYLOAD'; end if;
  if jsonb_array_length(p_payload->'gallery_urls')>4 or exists(select 1 from jsonb_array_elements(p_payload->'gallery_urls') x where jsonb_typeof(x)<>'string') then raise exception 'CHARACTER_INVALID_PAYLOAD'; end if;
  v_urls:=array[p_payload->>'profile_url']||array(select jsonb_array_elements_text(p_payload->'gallery_urls'));
  if cardinality(v_urls)<>(select count(distinct x) from unnest(v_urls) x) then raise exception 'CHARACTER_INVALID_MEDIA'; end if;
  foreach v_url in array v_urls loop
    v_kind:=case when v_url=v_urls[1] then 'profile' else 'gallery' end;
    select * into v_media from public.author_character_media where url=v_url and author_id=v_author and kind=v_kind for update;
    if not found or not coalesce((v_media.state='staged' or (v_media.state='attached' and v_media.character_id=v_row.id)),false) then raise exception 'CHARACTER_INVALID_MEDIA'; end if;
  end loop;
  v_clean:=v_clean||jsonb_build_object('profile_url',v_urls[1],'gallery_urls',p_payload->'gallery_urls','visibility',p_payload->>'visibility');
  if p_action='create' then
    insert into public.author_registered_characters(author_id,create_request_id,payload) values(v_author,p_request_id,v_clean) returning * into v_row;
  else
    update public.author_registered_characters set payload=v_clean,updated_at=now() where id=v_row.id returning * into v_row;
    update public.author_character_media set state='retired',character_id=null,retired_at=now() where character_id=v_row.id and not(url=any(v_urls));
  end if;
  update public.author_character_media set state='attached',character_id=v_row.id where author_id=v_author and url=any(v_urls);
  return jsonb_build_object('ok',true,'character',v_row.payload||jsonb_build_object('id',v_row.id,'created_at',v_row.created_at,'updated_at',v_row.updated_at));
end $$;
revoke all on function public.author_character_action_v1(text,text,uuid,uuid,jsonb,text,integer,integer) from public,anon,authenticated;
grant execute on function public.author_character_action_v1(text,text,uuid,uuid,jsonb,text,integer,integer) to service_role;
commit;
