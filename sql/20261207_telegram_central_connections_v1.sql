begin;

-- Independent connection registry: registering a chat does not assign it to a publisher.
create table if not exists public.telegram_connection_registry (
  language text not null check (language in ('km','en','zh','ko','ja')),
  chat_id text not null check (chat_id ~ '^-[1-9][0-9]{0,15}$' and chat_id::numeric >= -9007199254740991),
  kind text not null check (kind in ('channel','group')),
  title text not null check (char_length(trim(title)) between 1 and 200),
  promotion_verified_at timestamptz,
  event_verified_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (language,chat_id),
  check (promotion_verified_at is not null or event_verified_at is not null)
);
alter table public.telegram_connection_registry enable row level security;
revoke all on public.telegram_connection_registry from public,anon,authenticated;
grant select,insert,update on public.telegram_connection_registry to service_role;

-- Read existing destinations in place. No copy, deletion or activation of old assignments.
create or replace function public.telegram_connections_list_v1()
returns jsonb language sql stable security invoker set search_path='' as $$
  with sources as (
    select language,chat_id,kind,title,1 as priority,true as registered,
           false as promotion_assigned,false as promotion_enabled,
           false as event_assigned,false as event_enabled,
           promotion_verified_at,event_verified_at
    from public.telegram_connection_registry
    union all
    select s.language,s.channel_id,p.kind,p.title,2,false,true,s.enabled,false,false,
           null::timestamptz,null::timestamptz
    from public.telegram_promotion_settings s
    left join public.telegram_promotion_primary_destinations p
      on p.language=s.language and p.chat_id=s.channel_id
    where s.channel_id is not null
    union all
    select d.language,d.chat_id,d.kind,d.title,3,false,true,d.enabled,false,false,
           null::timestamptz,null::timestamptz
    from public.telegram_promotion_destinations d
    union all
    select e.language,e.channel_id,'channel'::text,e.channel_name,4,false,false,false,true,e.enabled,
           null::timestamptz,null::timestamptz
    from public.telegram_event_channels e where e.channel_id is not null
    union all
    select e.language,e.group_id,'group'::text,e.group_name,4,false,false,false,true,true,
           null::timestamptz,null::timestamptz
    from public.telegram_event_channels e where e.group_id is not null
  ), merged as (
    select language,chat_id,
      case when count(distinct kind)=1 then min(kind) else null end as kind,
      (array_agg(title order by priority,title) filter (where nullif(trim(title),'') is not null))[1] as title,
      bool_or(registered) as registered,
      bool_or(promotion_assigned) as promotion_assigned,
      bool_or(promotion_enabled) as promotion_enabled,
      bool_or(event_assigned) as event_assigned,
      bool_or(event_enabled) as event_enabled,
      max(promotion_verified_at) as promotion_verified_at,
      max(event_verified_at) as event_verified_at
    from sources group by language,chat_id
  )
  select jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(merged) order by language,chat_id),'[]'::jsonb)) from merged;
$$;

-- Only the server, after Telegram verification, may call this RPC.
-- Blank form fields never erase old connections. No publishing tables are modified.
create or replace function public.telegram_connections_register_v1(p_language text,p_rows jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare checked_at timestamptz := clock_timestamp();
begin
  if p_language is null or p_language not in ('km','en','zh','ko','ja')
     or p_rows is null or jsonb_typeof(p_rows)<>'array' then
    raise exception using errcode='22023',message='TELEGRAM_CONNECTION_INVALID';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 2 or exists (
    select 1 from jsonb_array_elements(p_rows) x
    where jsonb_typeof(x)<>'object' or jsonb_typeof(x->'promotion_verified') is distinct from 'boolean'
      or jsonb_typeof(x->'event_verified') is distinct from 'boolean'
  ) then raise exception using errcode='22023',message='TELEGRAM_CONNECTION_INVALID'; end if;
  if exists (
    select 1 from jsonb_to_recordset(p_rows) x(chat_id text,kind text,title text,promotion_verified boolean,event_verified boolean)
    where x.chat_id is null or x.chat_id !~ '^-[1-9][0-9]{0,15}$'
      or x.kind is null or x.kind not in ('channel','group')
      or x.title is null or char_length(trim(x.title)) not between 1 and 200
      or not (x.promotion_verified or x.event_verified)
  ) or (select count(distinct x->>'chat_id') from jsonb_array_elements(p_rows) x)<>jsonb_array_length(p_rows)
    or (select count(distinct x->>'kind') from jsonb_array_elements(p_rows) x)<>jsonb_array_length(p_rows)
  then raise exception using errcode='22023',message='TELEGRAM_CONNECTION_INVALID'; end if;
  if exists (select 1 from jsonb_to_recordset(p_rows) x(chat_id text) where x.chat_id::numeric < -9007199254740991)
  then raise exception using errcode='22023',message='TELEGRAM_CONNECTION_INVALID'; end if;

  insert into public.telegram_connection_registry(language,chat_id,kind,title,promotion_verified_at,event_verified_at,updated_at)
  select p_language,x.chat_id,x.kind,trim(x.title),
    case when x.promotion_verified then checked_at end,
    case when x.event_verified then checked_at end,checked_at
  from jsonb_to_recordset(p_rows) x(chat_id text,kind text,title text,promotion_verified boolean,event_verified boolean)
  order by x.chat_id
  on conflict(language,chat_id) do update set
    kind=excluded.kind,title=excluded.title,
    promotion_verified_at=excluded.promotion_verified_at,event_verified_at=excluded.event_verified_at,
    updated_at=excluded.updated_at;
  return public.telegram_connections_list_v1();
end;
$$;

revoke all on function public.telegram_connections_list_v1(),public.telegram_connections_register_v1(text,jsonb) from public,anon,authenticated;
grant execute on function public.telegram_connections_list_v1(),public.telegram_connections_register_v1(text,jsonb) to service_role;
commit;
