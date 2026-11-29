begin;
alter table public.social_oauth_states drop constraint if exists social_oauth_states_provider_check;
alter table public.social_oauth_states add constraint social_oauth_states_provider_check check(provider in ('facebook','threads','tiktok'));
create or replace function public.social_oauth_state_issue_v1(p_state_hash text,p_actor_id text,p_session_hash text,p_provider text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if p_state_hash is null or p_state_hash !~ '^[0-9a-f]{64}$' or p_session_hash is null or p_session_hash !~ '^[0-9a-f]{64}$' or p_actor_id is null or char_length(p_actor_id) not between 1 and 128 or p_provider is null or p_provider not in ('facebook','threads','tiktok') then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('shadow-social-oauth:'||p_actor_id,0));
  delete from public.social_oauth_states where state_hash in (select state_hash from public.social_oauth_states where expires_at<=clock_timestamp() order by expires_at limit 100 for update skip locked);
  if (select count(*) from public.social_oauth_states where actor_id=p_actor_id and expires_at>clock_timestamp())>=5 then return false; end if;
  insert into public.social_oauth_states(state_hash,actor_id,session_hash,provider,expires_at) values(p_state_hash,p_actor_id,p_session_hash,p_provider,clock_timestamp()+interval '10 minutes');
  return true;
end;
$$;
revoke all on function public.social_oauth_state_issue_v1(text,text,text,text) from public,anon,authenticated;
grant execute on function public.social_oauth_state_issue_v1(text,text,text,text) to service_role;
create table if not exists public.social_tiktok_accounts (
  id uuid primary key default gen_random_uuid(),
  app_key text not null check(char_length(app_key) between 1 and 256),
  external_id text not null check(char_length(external_id) between 1 and 256),
  display_name text not null check(char_length(trim(display_name)) between 1 and 300 and char_length(display_name)<=300),
  scope text not null check(char_length(scope) between 1 and 1024),
  credential_ciphertext text not null check(char_length(credential_ciphertext)<=100000 and credential_ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  token_expires_at timestamptz not null,
  refresh_expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique(app_key,external_id)
);
create index if not exists social_tiktok_accounts_list_v8_idx on public.social_tiktok_accounts(app_key,created_at desc,id);
alter table public.social_tiktok_accounts enable row level security;
revoke all on public.social_tiktok_accounts from public,anon,authenticated;
grant select,insert,update,delete on public.social_tiktok_accounts to service_role;
commit;
