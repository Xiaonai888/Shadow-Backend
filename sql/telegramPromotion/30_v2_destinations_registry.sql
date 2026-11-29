begin;

create table if not exists public.telegram_promotion_destinations (
  id uuid primary key default gen_random_uuid(),
  language text not null references public.telegram_promotion_settings(language) on delete restrict check(language in ('km','en','zh','ko','ja')),
  chat_id text not null unique check(chat_id ~ '^-[1-9][0-9]{0,15}$'),
  kind text not null check(kind in ('channel','group')),
  title text not null check(char_length(title) between 1 and 200),
  enabled boolean not null default true,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create index if not exists telegram_promotion_destinations_language_idx on public.telegram_promotion_destinations(language,created_at,id);
alter table public.telegram_promotion_destinations enable row level security;
revoke all on public.telegram_promotion_destinations from public,anon,authenticated;
grant select,insert,update,delete on public.telegram_promotion_destinations to service_role;

create or replace function public.telegram_promotion_destinations_list_v1(p_language text)
returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('language',s.language,'legacyChatId',s.channel_id,'promotionEnabled',s.enabled,'items',coalesce((select jsonb_agg(to_jsonb(d) order by d.created_at,d.id) from (select id,chat_id,kind,title,enabled,updated_at,created_at from public.telegram_promotion_destinations where language=s.language order by created_at,id limit 20) d),'[]'::jsonb))
from public.telegram_promotion_settings s where s.language=p_language;
$$;

create or replace function public.telegram_promotion_destination_add_v1(p_language text,p_chat_id text,p_kind text,p_title text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare item public.telegram_promotion_destinations%rowtype;
begin
  if p_language is null or p_language not in ('km','en','zh','ko','ja') or p_chat_id is null or p_chat_id !~ '^-[1-9][0-9]{0,15}$' or p_kind is null or p_kind not in ('channel','group') or p_title is null or char_length(trim(p_title)) not between 1 and 200 then return jsonb_build_object('state','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended('telegram-promotion-destinations-v1',0));
  perform 1 from public.telegram_promotion_settings where language=p_language for update;
  if not found then return jsonb_build_object('state','not_found'); end if;
  if exists(select 1 from public.telegram_promotion_settings where channel_id=p_chat_id) then return jsonb_build_object('state','legacy_exists'); end if;
  select * into item from public.telegram_promotion_destinations where chat_id=p_chat_id;
  if found then
    if item.language<>p_language then return jsonb_build_object('state','language_conflict'); end if;
    return jsonb_build_object('state','exists','item',to_jsonb(item)-'language');
  end if;
  if (select count(*) from public.telegram_promotion_destinations where language=p_language)>=20 then return jsonb_build_object('state','limit'); end if;
  insert into public.telegram_promotion_destinations(language,chat_id,kind,title) values(p_language,p_chat_id,p_kind,trim(p_title)) returning * into item;
  return jsonb_build_object('state','saved','item',to_jsonb(item)-'language');
end;
$$;

create or replace function public.telegram_promotion_destination_enable_v1(p_language text,p_id uuid,p_enabled boolean,p_revision timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare item public.telegram_promotion_destinations%rowtype;
begin
  if p_language is null or p_language not in ('km','en','zh','ko','ja') or p_id is null or p_enabled is null or p_revision is null then return jsonb_build_object('state','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended('telegram-promotion-destinations-v1',0));
  select * into item from public.telegram_promotion_destinations where id=p_id and language=p_language for update;
  if not found then return jsonb_build_object('state','not_found'); end if;
  if item.updated_at is distinct from p_revision then return jsonb_build_object('state','conflict'); end if;
  if p_enabled and exists(select 1 from public.telegram_promotion_settings where channel_id=item.chat_id) then return jsonb_build_object('state','legacy_exists'); end if;
  update public.telegram_promotion_destinations set enabled=p_enabled,updated_at=greatest(clock_timestamp(),item.updated_at+interval '1 microsecond') where id=p_id returning * into item;
  return jsonb_build_object('state','saved','item',to_jsonb(item)-'language');
end;
$$;

create or replace function public.telegram_promotion_destination_remove_v1(p_language text,p_id uuid,p_revision timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare item public.telegram_promotion_destinations%rowtype;
begin
  if p_language is null or p_language not in ('km','en','zh','ko','ja') or p_id is null or p_revision is null then return 'invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended('telegram-promotion-destinations-v1',0));
  select * into item from public.telegram_promotion_destinations where id=p_id and language=p_language for update;
  if not found then return 'not_found'; end if;
  if item.updated_at is distinct from p_revision or item.enabled then return 'conflict'; end if;
  delete from public.telegram_promotion_destinations where id=p_id;
  return 'removed';
end;
$$;

revoke all on function public.telegram_promotion_destinations_list_v1(text),public.telegram_promotion_destination_add_v1(text,text,text,text),public.telegram_promotion_destination_enable_v1(text,uuid,boolean,timestamptz),public.telegram_promotion_destination_remove_v1(text,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.telegram_promotion_destinations_list_v1(text),public.telegram_promotion_destination_add_v1(text,text,text,text),public.telegram_promotion_destination_enable_v1(text,uuid,boolean,timestamptz),public.telegram_promotion_destination_remove_v1(text,uuid,timestamptz) to service_role;
commit;
