begin;

create table if not exists public.telegram_promotion_primary_destinations (
  language text primary key references public.telegram_promotion_settings(language) on delete restrict,
  chat_id text not null unique check(chat_id ~ '^-100[0-9]{1,13}$'),
  kind text not null check(kind in ('channel','group')),
  title text not null check(char_length(title) between 1 and 200),
  created_at timestamptz not null default clock_timestamp()
);
alter table public.telegram_promotion_primary_destinations enable row level security;
revoke all on public.telegram_promotion_primary_destinations from public,anon,authenticated;
grant select,insert on public.telegram_promotion_primary_destinations to service_role;

create or replace function public.telegram_promotion_primary_get_v1(p_language text)
returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('language',s.language,'chatId',s.channel_id,'kind',p.kind,'title',p.title,'enabled',s.enabled,'revision',s.updated_at)
from public.telegram_promotion_settings s left join public.telegram_promotion_primary_destinations p on p.language=s.language and p.chat_id=s.channel_id
where s.language=p_language;
$$;

create or replace function public.telegram_promotion_primary_set_v1(p_language text,p_chat_id text,p_kind text,p_title text,p_revision timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.telegram_promotion_settings%rowtype; d public.telegram_promotion_destinations%rowtype;
begin
  if p_language is null or p_language not in ('km','en','zh','ko','ja') or p_chat_id is null or p_chat_id !~ '^-100[0-9]{1,13}$' or p_kind is null or p_kind not in ('channel','group') or p_title is null or char_length(trim(p_title)) not between 1 and 200 or p_revision is null then return jsonb_build_object('state','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended('telegram-promotion-destinations-v1',0));
  select * into s from public.telegram_promotion_settings where language=p_language for update;
  if not found then return jsonb_build_object('state','not_found'); end if;
  if s.updated_at is distinct from p_revision then return jsonb_build_object('state','conflict'); end if;
  if s.channel_id is not null or s.enabled or s.enabled_at is not null or exists(select 1 from public.telegram_promotion_primary_destinations where language=p_language) then return jsonb_build_object('state','primary_exists'); end if;
  if exists(select 1 from public.telegram_promotion_settings where channel_id=p_chat_id) or exists(select 1 from public.telegram_promotion_primary_destinations where chat_id=p_chat_id) then return jsonb_build_object('state','destination_conflict'); end if;
  select * into d from public.telegram_promotion_destinations where chat_id=p_chat_id for update;
  if found then
    if d.language<>p_language or not d.enabled or d.kind<>p_kind or exists(select 1 from public.telegram_promotion_destination_deliveries where destination_id=d.id) then return jsonb_build_object('state','destination_conflict'); end if;
    delete from public.telegram_promotion_destinations where id=d.id;
  end if;
  insert into public.telegram_promotion_primary_destinations(language,chat_id,kind,title) values(p_language,p_chat_id,p_kind,trim(p_title));
  update public.telegram_promotion_settings set channel_id=p_chat_id,updated_at=greatest(clock_timestamp(),s.updated_at+interval '1 microsecond') where language=p_language;
  return jsonb_build_object('state','saved','item',public.telegram_promotion_primary_get_v1(p_language));
end;
$$;

revoke all on function public.telegram_promotion_primary_get_v1(text),public.telegram_promotion_primary_set_v1(text,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.telegram_promotion_primary_get_v1(text),public.telegram_promotion_primary_set_v1(text,text,text,text,timestamptz) to service_role;
commit;
