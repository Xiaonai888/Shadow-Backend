-- Daily unique authenticated reader views. Cambodia calendar day (UTC+7).
-- Guests may browse later, but cannot generate counted views. No IP/device data stored.
begin;
create table if not exists public.author_character_daily_views (
 character_id uuid not null references public.author_registered_characters(id) on delete cascade,
 reader_user_id text not null check(char_length(reader_user_id) between 1 and 128),
 view_day date not null,
 created_at timestamptz not null default now(),
 primary key(character_id,reader_user_id,view_day)
);
create index if not exists author_character_daily_views_day_idx on public.author_character_daily_views(view_day,character_id);
alter table public.author_character_daily_views enable row level security;
revoke all on public.author_character_daily_views from public,anon,authenticated,service_role;
grant select,insert,delete on public.author_character_daily_views to service_role;

-- Caller identity MUST be supplied by verified requireUser middleware, never by browser JSON.
create or replace function public.author_character_record_view_v1(p_character_id uuid,p_reader_user_id text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_owner text; v_count integer; v_day date := (now() at time zone 'Asia/Phnom_Penh')::date;
begin
 if p_reader_user_id is null or char_length(btrim(p_reader_user_id)) not between 1 and 128 then raise exception 'CHARACTER_READER_REQUIRED'; end if;
 select a.user_id::text into v_owner from public.author_registered_characters c
 join public.author_pages a on a.id::text=c.author_id and a.status='active'
 where c.id=p_character_id and c.deleted_at is null and c.payload->>'visibility'='public'
 and exists(select 1 from public.author_character_media m where m.character_id=c.id and m.author_id=c.author_id and m.kind='profile' and m.state='attached' and m.url=c.payload->>'profile_url')
 for share of c,a;
 if not found then raise exception 'CHARACTER_NOT_FOUND'; end if;
 if v_owner=p_reader_user_id then return jsonb_build_object('ok',true,'counted',false); end if;
 insert into public.author_character_daily_views(character_id,reader_user_id,view_day) values(p_character_id,p_reader_user_id,v_day) on conflict do nothing;
 get diagnostics v_count=row_count;
 return jsonb_build_object('ok',true,'counted',v_count=1);
end $$;

-- Bounded maintenance; scheduler integration later. Retain 30 calendar days.
create or replace function public.author_character_prune_views_v1(p_limit integer default 5000)
returns integer language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_count integer;
begin
 with stale as (
  select character_id,reader_user_id,view_day from public.author_character_daily_views
  where view_day<(now() at time zone 'Asia/Phnom_Penh')::date-29
  order by view_day,character_id,reader_user_id limit least(10000,greatest(1,coalesce(p_limit,5000))) for update skip locked
 ) delete from public.author_character_daily_views v using stale s
 where v.character_id=s.character_id and v.reader_user_id=s.reader_user_id and v.view_day=s.view_day;
 get diagnostics v_count=row_count; return v_count;
end $$;
revoke all on function public.author_character_record_view_v1(uuid,text),public.author_character_prune_views_v1(integer) from public,anon,authenticated;
grant execute on function public.author_character_record_view_v1(uuid,text),public.author_character_prune_views_v1(integer) to service_role;
commit;
