begin;
set local lock_timeout='5s';

alter table public.social_tiktok_admin_connections add column if not exists refresh_state text not null default 'ready' check(refresh_state in ('ready','refreshing','reauth_required'));
alter table public.social_tiktok_admin_connections add column if not exists refresh_lease_id uuid;
alter table public.social_tiktok_admin_connections add column if not exists refresh_lease_until timestamptz;
create index if not exists social_tiktok_refresh_due_v13_idx on public.social_tiktok_admin_connections(client_key,token_expires_at,id) where refresh_state='ready';
create index if not exists social_tiktok_refresh_lease_v13_idx on public.social_tiktok_admin_connections(client_key,refresh_lease_until) where refresh_state='refreshing';

create or replace function public.social_tiktok_account_save_v12(p_client text,p_external text,p_name text,p_cipher text,p_expires timestamptz,p_refresh_expires timestamptz)
returns uuid language plpgsql security invoker set search_path='' as $$
declare account_id uuid;
begin
  if p_client is null or p_client !~ '^[A-Za-z0-9_-]{1,128}$' or p_external is null or p_external !~ '^[A-Za-z0-9_-]{1,128}$' or p_name is null or char_length(trim(p_name)) not between 1 and 300 or p_cipher is null or char_length(p_cipher)>65536 or p_cipher !~ '^tt1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or p_expires is null or p_expires<=clock_timestamp() or p_refresh_expires is null or p_refresh_expires<=clock_timestamp() then raise exception using errcode='22023',message='SOCIAL_TIKTOK_ACCOUNT_INVALID'; end if;
  insert into public.social_tiktok_admin_connections as c(client_key,external_id,display_name,token_ciphertext,token_expires_at,refresh_expires_at)
    values(p_client,p_external,trim(p_name),p_cipher,p_expires,p_refresh_expires)
    on conflict(client_key,external_id) do update set display_name=excluded.display_name,token_ciphertext=excluded.token_ciphertext,token_expires_at=excluded.token_expires_at,refresh_expires_at=excluded.refresh_expires_at,refresh_state='ready',refresh_lease_id=null,refresh_lease_until=null,updated_at=greatest(clock_timestamp(),c.updated_at+interval '1 microsecond')
    where c.refresh_state<>'refreshing' or c.refresh_lease_until<=clock_timestamp()
    returning id into account_id;
  if account_id is null then raise exception using errcode='40001',message='SOCIAL_TIKTOK_REFRESH_IN_PROGRESS'; end if;
  return account_id;
end;
$$;

create or replace function public.social_tiktok_account_list_v12(p_client text,p_language text,p_page integer)
returns jsonb language sql stable security invoker set search_path='' as $$
with rows as materialized (
  select id,external_id,display_name,promotion_language,token_expires_at,refresh_expires_at,updated_at,created_at,
    case when refresh_state='reauth_required' or (refresh_state='refreshing' and refresh_lease_until<=now()) or refresh_expires_at<=now() then 'reauth_required' when token_expires_at<=now() then 'refresh_required' else 'connected' end as status
  from public.social_tiktok_admin_connections
  where client_key=p_client and p_language in ('all','unassigned','km','en','zh','ko','ja') and p_page between 1 and 1000
    and (p_language='all' or (p_language='unassigned' and promotion_language is null) or promotion_language=p_language)
  order by created_at desc,id desc limit 11 offset ((greatest(1,least(1000,coalesce(p_page,1)))-1)*10)
), page as (select * from rows order by created_at desc,id desc limit 10)
select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(page) order by created_at desc,id desc) from page),'[]'::jsonb),'page',p_page,'hasMore',(select count(*)>10 from rows));
$$;

create or replace function public.social_tiktok_refresh_claim_v13(p_client text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
  if p_client is null or p_client !~ '^[A-Za-z0-9_-]{1,128}$' then raise exception using errcode='22023',message='SOCIAL_TIKTOK_CLIENT_INVALID'; end if;
  with expired as (
    select id from public.social_tiktok_admin_connections where client_key=p_client and refresh_state='refreshing' and refresh_lease_until<=clock_timestamp() order by refresh_lease_until,id limit 20 for update skip locked
  )
  update public.social_tiktok_admin_connections c set refresh_state='reauth_required',refresh_lease_id=null,refresh_lease_until=null,updated_at=greatest(clock_timestamp(),c.updated_at+interval '1 microsecond') from expired e where c.id=e.id;
  with due as (
    select id from public.social_tiktok_admin_connections where client_key=p_client and refresh_state='ready' and refresh_expires_at>clock_timestamp() and token_expires_at<=clock_timestamp()+interval '20 minutes' order by token_expires_at,id limit 1 for update skip locked
  ), claimed as (
    update public.social_tiktok_admin_connections c set refresh_state='refreshing',refresh_lease_id=gen_random_uuid(),refresh_lease_until=clock_timestamp()+interval '5 minutes'
    from due where c.id=due.id returning c.id,c.external_id,c.token_ciphertext,c.refresh_lease_id,c.refresh_lease_until
  ) select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) into result from claimed;
  return result;
end;
$$;

create or replace function public.social_tiktok_refresh_finish_v13(p_client text,p_id uuid,p_lease uuid,p_cipher text,p_expires timestamptz,p_refresh_expires timestamptz,p_reauth boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if p_client is null or p_client !~ '^[A-Za-z0-9_-]{1,128}$' or p_id is null or p_lease is null or p_reauth is null then return false; end if;
  if p_reauth then
    if p_cipher is not null or p_expires is not null or p_refresh_expires is not null then return false; end if;
  else
    if p_cipher is null or char_length(p_cipher)>65536 or p_cipher !~ '^tt1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or p_expires is null or p_expires<=clock_timestamp() or p_refresh_expires is null or p_refresh_expires<=clock_timestamp() then return false; end if;
  end if;
  update public.social_tiktok_admin_connections set token_ciphertext=case when p_reauth then token_ciphertext else p_cipher end,
    token_expires_at=case when p_reauth then token_expires_at else p_expires end,
    refresh_expires_at=case when p_reauth then refresh_expires_at else p_refresh_expires end,
    refresh_state=case when p_reauth then 'reauth_required' else 'ready' end,
    refresh_lease_id=null,refresh_lease_until=null,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond')
  where client_key=p_client and id=p_id and refresh_state='refreshing' and refresh_lease_id=p_lease and refresh_lease_until>clock_timestamp();
  return found;
end;
$$;

revoke all on function public.social_tiktok_account_save_v12(text,text,text,text,timestamptz,timestamptz),public.social_tiktok_account_list_v12(text,text,integer),public.social_tiktok_refresh_claim_v13(text),public.social_tiktok_refresh_finish_v13(text,uuid,uuid,text,timestamptz,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.social_tiktok_account_save_v12(text,text,text,text,timestamptz,timestamptz),public.social_tiktok_account_list_v12(text,text,integer),public.social_tiktok_refresh_claim_v13(text),public.social_tiktok_refresh_finish_v13(text,uuid,uuid,text,timestamptz,timestamptz,boolean) to service_role;
commit;
