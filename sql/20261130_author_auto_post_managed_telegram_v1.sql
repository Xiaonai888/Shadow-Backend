begin;

create table if not exists public.author_auto_post_telegram_link_sessions (
 author_id uuid primary key references public.author_pages(id) on delete cascade,
 user_id uuid not null,
 session_hash text not null check (session_hash ~ '^[a-f0-9]{64}$'),
 challenge_hash text not null unique check (challenge_hash ~ '^[a-f0-9]{64}$'),
 request_id integer not null unique check (request_id between 2 and 2147483646 and request_id % 2 = 0),
 telegram_user_id text check (telegram_user_id ~ '^[1-9][0-9]{0,19}$'),
 chat_id text check (chat_id ~ '^-[1-9][0-9]{0,19}$'),
 chat_name text check (char_length(chat_name) between 1 and 300),
 phase text not null default 'pending' check (phase in ('pending','bound','ready','connected')),
 connection_id uuid,
 expires_at timestamptz not null,
 check ((phase='pending')=(telegram_user_id is null)),
 check ((phase in ('ready','connected'))=(chat_id is not null and chat_name is not null)),
 check ((phase='connected')=(connection_id is not null))
);
create index if not exists author_auto_post_telegram_link_expiry_idx on public.author_auto_post_telegram_link_sessions(expires_at);
alter table public.author_auto_post_telegram_link_sessions enable row level security;
revoke all on public.author_auto_post_telegram_link_sessions from public,anon,authenticated;
grant select,insert,update,delete on public.author_auto_post_telegram_link_sessions to service_role;

create or replace function public.author_auto_post_telegram_link_v1(
 p_action text,p_author uuid default null,p_user uuid default null,p_session text default null,
 p_hash text default null,p_request integer default null,p_tg_user text default null,
 p_chat text default null,p_name text default null,p_cipher text default null
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.author_auto_post_telegram_link_sessions%rowtype; access jsonb; saved jsonb;
begin
 if p_action is null or p_action not in ('issue','bind','lookup','ready','status','confirm','cancel') then return jsonb_build_object('state','invalid'); end if;
 if p_action in ('issue','status','confirm','cancel') then
  if p_author is null or p_user is null or p_session is null or p_session !~ '^[a-f0-9]{64}$' then return jsonb_build_object('state','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||p_author::text,0));
  if p_action in ('issue','confirm') then
   access:=public.author_auto_post_other_access_v1(p_user,'telegram');
   if access->>'state' is distinct from 'ok' then return access; end if;
   if access->>'author_id' is distinct from p_author::text then return jsonb_build_object('state','not_found'); end if;
  end if;
  if p_action='issue' then
   if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' or p_request is null or p_request not between 2 and 2147483646 or p_request%2<>0 then return jsonb_build_object('state','invalid'); end if;
   delete from public.author_auto_post_telegram_link_sessions where author_id in (select author_id from public.author_auto_post_telegram_link_sessions where expires_at<=clock_timestamp() order by expires_at limit 100 for update skip locked);
   insert into public.author_auto_post_telegram_link_sessions(author_id,user_id,session_hash,challenge_hash,request_id,expires_at)
   values(p_author,p_user,p_session,p_hash,p_request,clock_timestamp()+interval '10 minutes')
   on conflict(author_id) do update set user_id=excluded.user_id,session_hash=excluded.session_hash,challenge_hash=excluded.challenge_hash,request_id=excluded.request_id,expires_at=excluded.expires_at,telegram_user_id=null,chat_id=null,chat_name=null,connection_id=null,phase='pending' returning * into r;
  else
   select * into r from public.author_auto_post_telegram_link_sessions where author_id=p_author and user_id=p_user and session_hash=p_session and expires_at>clock_timestamp() for update;
   if not found then return jsonb_build_object('state','not_found'); end if;
   if p_action='cancel' then
    delete from public.author_auto_post_telegram_link_sessions where author_id=p_author;
    return jsonb_build_object('state','ok','phase','cancelled');
   end if;
   if p_action='confirm' then
    if p_hash is distinct from r.challenge_hash or p_chat is distinct from r.chat_id or p_tg_user is distinct from r.telegram_user_id or r.phase not in ('ready','connected') then return jsonb_build_object('state','conflict'); end if;
    if r.phase='ready' then
     if p_cipher is null or char_length(p_cipher)>100000 or p_cipher !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or p_name is null or char_length(trim(p_name)) not between 1 and 300 then return jsonb_build_object('state','invalid'); end if;
     perform pg_advisory_xact_lock(hashtextextended('author_auto_post_telegram_chat:'||r.chat_id,0));
     if exists(select 1 from public.social_media_connections where owner_type='author' and owner_id<>p_author::text and platform='telegram' and external_id=r.chat_id and status<>'revoked') then return jsonb_build_object('state','conflict'); end if;
     saved:=public.author_auto_post_other_save_v1(p_user,p_author,'telegram',r.chat_id,trim(p_name),p_cipher,null);
     if saved->>'state' is distinct from 'ok' then return saved; end if;
     update public.author_auto_post_telegram_link_sessions set phase='connected',connection_id=(saved->>'connection_id')::uuid,chat_name=trim(p_name) where author_id=p_author returning * into r;
    end if;
   end if;
  end if;
 else
  if p_tg_user is null or p_tg_user !~ '^[1-9][0-9]{0,19}$' then return jsonb_build_object('state','invalid'); end if;
  if p_action='bind' then
   if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then return jsonb_build_object('state','invalid'); end if;
   select * into r from public.author_auto_post_telegram_link_sessions where challenge_hash=p_hash and expires_at>clock_timestamp() for update;
   if not found or r.phase not in ('pending','bound') or (r.telegram_user_id is not null and r.telegram_user_id<>p_tg_user) then return jsonb_build_object('state','not_found'); end if;
   update public.author_auto_post_telegram_link_sessions set phase='bound',telegram_user_id=p_tg_user where author_id=r.author_id returning * into r;
  else
   if p_request is null or p_request<2 then return jsonb_build_object('state','invalid'); end if;
   select * into r from public.author_auto_post_telegram_link_sessions where request_id=p_request-(p_request%2) and telegram_user_id=p_tg_user and expires_at>clock_timestamp() for update;
   if not found or r.phase not in ('bound','ready') then return jsonb_build_object('state','not_found'); end if;
   if p_action='ready' then
    if p_hash is distinct from r.challenge_hash or p_chat is null or p_chat !~ '^-[1-9][0-9]{0,19}$' or p_name is null or char_length(trim(p_name)) not between 1 and 300 then return jsonb_build_object('state','invalid'); end if;
    if r.phase='ready' and r.chat_id<>p_chat then return jsonb_build_object('state','conflict'); end if;
    update public.author_auto_post_telegram_link_sessions set phase='ready',chat_id=p_chat,chat_name=trim(p_name) where author_id=r.author_id returning * into r;
   end if;
  end if;
 end if;
 return jsonb_build_object('state','ok','phase',r.phase,'challenge_hash',r.challenge_hash,'request_id',r.request_id,'telegram_user_id',r.telegram_user_id,'chat_id',r.chat_id,'chat_name',r.chat_name,'connection_id',r.connection_id,'expires_at',r.expires_at);
end;
$$;
revoke all on function public.author_auto_post_telegram_link_v1(text,uuid,uuid,text,text,integer,text,text,text,text) from public,anon,authenticated;
grant execute on function public.author_auto_post_telegram_link_v1(text,uuid,uuid,text,text,integer,text,text,text,text) to service_role;
commit;
