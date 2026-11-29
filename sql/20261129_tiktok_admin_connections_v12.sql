begin;

create table if not exists public.social_tiktok_oauth_states (
  state_hash text primary key check(state_hash ~ '^[0-9a-f]{64}$'),
  actor_id text not null check(char_length(actor_id) between 1 and 128),
  session_hash text not null check(session_hash ~ '^[0-9a-f]{64}$'),
  client_key text not null check(client_key ~ '^[A-Za-z0-9_-]{1,128}$'),
  expires_at timestamptz not null,
  unique(actor_id,session_hash,client_key)
);
create index if not exists social_tiktok_oauth_expiry_v12_idx on public.social_tiktok_oauth_states(expires_at);
create table if not exists public.social_tiktok_admin_connections (
  id uuid primary key default gen_random_uuid(),
  client_key text not null check(client_key ~ '^[A-Za-z0-9_-]{1,128}$'),
  external_id text not null check(external_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  display_name text not null check(char_length(trim(display_name)) between 1 and 300),
  token_ciphertext text not null check(char_length(token_ciphertext)<=65536 and token_ciphertext ~ '^tt1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  token_expires_at timestamptz not null,
  refresh_expires_at timestamptz not null,
  promotion_language text check(promotion_language in ('km','en','zh','ko','ja')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique(client_key,external_id)
);
create index if not exists social_tiktok_admin_page_v12_idx on public.social_tiktok_admin_connections(client_key,created_at desc,id desc);
alter table public.social_tiktok_oauth_states enable row level security;
alter table public.social_tiktok_admin_connections enable row level security;
revoke all on public.social_tiktok_oauth_states,public.social_tiktok_admin_connections from public,anon,authenticated;
grant select,insert,delete on public.social_tiktok_oauth_states to service_role;
grant select,insert,update,delete on public.social_tiktok_admin_connections to service_role;

create or replace function public.social_tiktok_state_issue_v12(p_hash text,p_actor text,p_session text,p_client text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_actor is null or char_length(p_actor) not between 1 and 128 or p_session is null or p_session !~ '^[0-9a-f]{64}$' or p_client is null or p_client !~ '^[A-Za-z0-9_-]{1,128}$' then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('shadow-tiktok-state:'||p_actor,0));
  delete from public.social_tiktok_oauth_states where state_hash in (select state_hash from public.social_tiktok_oauth_states where expires_at<=clock_timestamp() order by expires_at limit 100 for update skip locked);
  if (select count(*) from public.social_tiktok_oauth_states where actor_id=p_actor and expires_at>clock_timestamp() and (session_hash<>p_session or client_key<>p_client))>=5 then return false; end if;
  delete from public.social_tiktok_oauth_states where actor_id=p_actor and session_hash=p_session and client_key=p_client;
  insert into public.social_tiktok_oauth_states(state_hash,actor_id,session_hash,client_key,expires_at) values(p_hash,p_actor,p_session,p_client,clock_timestamp()+interval '10 minutes');
  return true;
end;
$$;

create or replace function public.social_tiktok_state_consume_v12(p_hash text,p_actor text,p_session text,p_client text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  delete from public.social_tiktok_oauth_states where state_hash=p_hash and actor_id=p_actor and session_hash=p_session and client_key=p_client and expires_at>clock_timestamp();
  return found;
end;
$$;

create or replace function public.social_tiktok_account_save_v12(p_client text,p_external text,p_name text,p_cipher text,p_expires timestamptz,p_refresh_expires timestamptz)
returns uuid language plpgsql security invoker set search_path='' as $$
declare account_id uuid;
begin
  if p_client is null or p_client !~ '^[A-Za-z0-9_-]{1,128}$' or p_external is null or p_external !~ '^[A-Za-z0-9_-]{1,128}$' or p_name is null or char_length(trim(p_name)) not between 1 and 300 or p_cipher is null or char_length(p_cipher)>65536 or p_cipher !~ '^tt1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or p_expires is null or p_expires<=clock_timestamp() or p_refresh_expires is null or p_refresh_expires<=clock_timestamp() then raise exception using errcode='22023',message='SOCIAL_TIKTOK_ACCOUNT_INVALID'; end if;
  insert into public.social_tiktok_admin_connections as c(client_key,external_id,display_name,token_ciphertext,token_expires_at,refresh_expires_at)
    values(p_client,p_external,trim(p_name),p_cipher,p_expires,p_refresh_expires)
    on conflict(client_key,external_id) do update set display_name=excluded.display_name,token_ciphertext=excluded.token_ciphertext,token_expires_at=excluded.token_expires_at,refresh_expires_at=excluded.refresh_expires_at,updated_at=greatest(clock_timestamp(),c.updated_at+interval '1 microsecond') returning id into account_id;
  return account_id;
end;
$$;

create or replace function public.social_tiktok_account_list_v12(p_client text,p_language text,p_page integer)
returns jsonb language sql stable security invoker set search_path='' as $$
with rows as materialized (
  select id,external_id,display_name,promotion_language,token_expires_at,refresh_expires_at,updated_at,created_at,
    case when refresh_expires_at<=now() then 'reauth_required' when token_expires_at<=now() then 'refresh_required' else 'connected' end as status
  from public.social_tiktok_admin_connections
  where client_key=p_client and p_language in ('all','unassigned','km','en','zh','ko','ja') and p_page between 1 and 1000
    and (p_language='all' or (p_language='unassigned' and promotion_language is null) or promotion_language=p_language)
  order by created_at desc,id desc limit 11 offset ((greatest(1,least(1000,coalesce(p_page,1)))-1)*10)
), page as (select * from rows order by created_at desc,id desc limit 10)
select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(page) order by created_at desc,id desc) from page),'[]'::jsonb),'page',p_page,'hasMore',(select count(*)>10 from rows));
$$;

create or replace function public.social_tiktok_account_language_v12(p_client text,p_id uuid,p_language text,p_revision timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if p_id is null or p_revision is null or (p_language is not null and p_language not in ('km','en','zh','ko','ja')) then return false; end if;
  update public.social_tiktok_admin_connections set promotion_language=p_language,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') where client_key=p_client and id=p_id and updated_at=p_revision;
  return found;
end;
$$;

create or replace function public.social_tiktok_account_remove_v12(p_client text,p_id uuid,p_revision timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  delete from public.social_tiktok_admin_connections where client_key=p_client and id=p_id and updated_at=p_revision;
  return found;
end;
$$;

revoke all on function public.social_tiktok_state_issue_v12(text,text,text,text),public.social_tiktok_state_consume_v12(text,text,text,text),public.social_tiktok_account_save_v12(text,text,text,text,timestamptz,timestamptz),public.social_tiktok_account_list_v12(text,text,integer),public.social_tiktok_account_language_v12(text,uuid,text,timestamptz),public.social_tiktok_account_remove_v12(text,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.social_tiktok_state_issue_v12(text,text,text,text),public.social_tiktok_state_consume_v12(text,text,text,text),public.social_tiktok_account_save_v12(text,text,text,text,timestamptz,timestamptz),public.social_tiktok_account_list_v12(text,text,integer),public.social_tiktok_account_language_v12(text,uuid,text,timestamptz),public.social_tiktok_account_remove_v12(text,uuid,timestamptz) to service_role;
commit;
