begin;

create table if not exists public.social_facebook_accounts (
  id uuid primary key default gen_random_uuid(),
  external_id text not null unique check (external_id ~ '^[0-9]{1,40}$'),
  display_name text not null check (char_length(trim(display_name)) between 1 and 300 and char_length(display_name)<=300),
  status text not null default 'connected' check (status in ('connected','reauth_required','revoked','disabled')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);

create table if not exists public.social_facebook_account_pages (
  account_id uuid not null references public.social_facebook_accounts(id) on delete cascade,
  connection_id uuid not null,
  owner_type text not null default 'admin' check (owner_type='admin'),
  owner_id text not null default 'shadow' check (owner_id='shadow'),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(account_id,connection_id),
  foreign key(connection_id,owner_type,owner_id) references public.social_media_connections(id,owner_type,owner_id) on delete restrict
);
create index if not exists social_facebook_account_pages_connection_v6_idx on public.social_facebook_account_pages(connection_id);
alter table public.social_facebook_accounts enable row level security;
alter table public.social_facebook_account_pages enable row level security;
revoke all on public.social_facebook_accounts,public.social_facebook_account_pages from public,anon,authenticated;
grant select,insert,update,delete on public.social_facebook_accounts,public.social_facebook_account_pages to service_role;

create or replace function public.social_facebook_import_admin_v6(p_profile_id text,p_display_name text,p_rows jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  profile_key uuid;
  imported jsonb;
  mapped integer;
  expected integer;
begin
  if p_profile_id is null or p_profile_id !~ '^[0-9]{1,40}$' or p_display_name is null or char_length(trim(p_display_name)) not between 1 and 300 or char_length(p_display_name)>300 or p_rows is null or jsonb_typeof(p_rows)<>'array' then
    raise exception using errcode='22023',message='SOCIAL_FACEBOOK_ACCOUNT_INVALID';
  end if;
  if jsonb_array_length(p_rows)>200 then raise exception using errcode='22023',message='SOCIAL_FACEBOOK_ACCOUNT_INVALID'; end if;
  if exists(select 1 from jsonb_array_elements(p_rows) x where jsonb_typeof(x)<>'object' or coalesce(x->>'platform','') not in ('facebook','instagram')) then
    raise exception using errcode='22023',message='SOCIAL_FACEBOOK_ACCOUNT_INVALID';
  end if;
  perform pg_advisory_xact_lock(721104,33009);
  imported:=public.social_oauth_import_admin_v2(p_rows);
  insert into public.social_facebook_accounts(external_id,display_name,status)
  values(p_profile_id,trim(p_display_name),'connected')
  on conflict(external_id) do update set display_name=excluded.display_name,status='connected',updated_at=clock_timestamp()
  returning id into profile_key;
  select count(*) into expected from jsonb_array_elements(p_rows) x where x->>'platform'='facebook';
  insert into public.social_facebook_account_pages(account_id,connection_id)
  select profile_key,c.id from jsonb_array_elements(p_rows) x
  join public.social_media_connections c on c.owner_type='admin' and c.owner_id='shadow' and c.platform='facebook' and c.external_id=x->>'external_id'
  where x->>'platform'='facebook'
  on conflict(account_id,connection_id) do update set updated_at=clock_timestamp();
  get diagnostics mapped=row_count;
  if mapped<>expected then raise exception using errcode='23514',message='SOCIAL_FACEBOOK_ACCOUNT_MAPPING_FAILED'; end if;
  delete from public.social_facebook_account_pages m where m.account_id=profile_key and not exists(
    select 1 from jsonb_array_elements(p_rows) x join public.social_media_connections c on c.owner_type='admin' and c.owner_id='shadow' and c.platform='facebook' and c.external_id=x->>'external_id'
    where x->>'platform'='facebook' and c.id=m.connection_id
  );
  return imported||jsonb_build_object('profileId',profile_key,'pageCount',mapped);
end;
$$;

create or replace function public.social_facebook_accounts_list_v6(p_page integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
  if p_page is null or p_page not between 1 and 10000 then raise exception using errcode='22023',message='SOCIAL_FACEBOOK_ACCOUNT_PAGE_INVALID'; end if;
  with selected as (
    select a.id,a.external_id,a.display_name,a.status from public.social_facebook_accounts a order by a.created_at desc,a.id limit 11 offset ((p_page-1)*10)
  ), visible as (
    select s.id,s.external_id,s.display_name,s.status,(select count(*) from public.social_facebook_account_pages m where m.account_id=s.id)::integer as page_count
    from selected s join public.social_facebook_accounts a on a.id=s.id order by a.created_at desc,a.id limit 10
  )
  select jsonb_build_object('page',p_page,'hasMore',(select count(*)>10 from selected),'items',coalesce((select jsonb_agg(to_jsonb(v) order by a.created_at desc,a.id) from visible v join public.social_facebook_accounts a on a.id=v.id),'[]'::jsonb)) into result;
  return result;
end;
$$;

create or replace function public.social_facebook_account_pages_list_v6(p_account_id uuid,p_page integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
  if p_account_id is null or p_page is null or p_page not between 1 and 10000 then raise exception using errcode='22023',message='SOCIAL_FACEBOOK_ACCOUNT_PAGE_INVALID'; end if;
  if not exists(select 1 from public.social_facebook_accounts where id=p_account_id) then return jsonb_build_object('state','not_found'); end if;
  with selected as (
    select c.id,c.external_id,c.display_name,case when c.status='connected' and c.token_expires_at is not null and c.token_expires_at<=now() then 'reauth_required' else c.status end as status
    from public.social_facebook_account_pages m join public.social_media_connections c on c.id=m.connection_id and c.owner_type=m.owner_type and c.owner_id=m.owner_id and c.platform='facebook'
    where m.account_id=p_account_id order by lower(c.display_name),c.id limit 11 offset ((p_page-1)*10)
  ), visible as (select * from selected order by lower(display_name),id limit 10)
  select jsonb_build_object('page',p_page,'hasMore',(select count(*)>10 from selected),'items',coalesce((select jsonb_agg(to_jsonb(v) order by lower(v.display_name),v.id) from visible v),'[]'::jsonb)) into result;
  return result;
end;
$$;

revoke all on function public.social_facebook_import_admin_v6(text,text,jsonb),public.social_facebook_accounts_list_v6(integer),public.social_facebook_account_pages_list_v6(uuid,integer) from public,anon,authenticated;
grant execute on function public.social_facebook_import_admin_v6(text,text,jsonb),public.social_facebook_accounts_list_v6(integer),public.social_facebook_account_pages_list_v6(uuid,integer) to service_role;

commit;
