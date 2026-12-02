-- Run AFTER author_character_registration_01.sql. Service role only.
-- Retiring a row is irreversible; deletion of the R2 object happens after commit.
begin;
alter table public.author_character_media add column if not exists cleanup_after timestamptz;
create index if not exists author_character_media_author_staged_idx on public.author_character_media(author_id) where state='staged';
create index if not exists author_character_media_retired_due_idx on public.author_character_media(cleanup_after,retired_at) where state='retired';

create or replace function public.author_character_register_media_v2(
  p_author_id text, p_url text, p_object_key text, p_kind text, p_bytes integer
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_existing public.author_character_media%rowtype;
begin
  if p_author_id is null or p_author_id !~ '^[a-zA-Z0-9_-]{1,128}$' or
     p_kind is null or p_kind not in ('profile','gallery') or p_bytes is null or p_bytes<16 or
     p_bytes>(case when p_kind='profile' then 204800 else 512000 end) or
     p_object_key is null or p_object_key !~ ('^author-characters/'||p_kind||'/'||p_author_id||'/[0-9]{10,17}-[0-9a-fA-F-]{36}\.webp$') or
     p_url is null or p_url !~ '^https://[^[:space:]?#]+$' or right(p_url,length(p_object_key)+1)<>'/'||p_object_key then
    raise exception 'CHARACTER_INVALID_MEDIA';
  end if;
  if not exists(select 1 from public.author_pages where id::text=p_author_id and status='active') then raise exception 'CHARACTER_AUTHOR_REQUIRED'; end if;
  insert into public.author_character_quotas(author_id) values(p_author_id) on conflict do nothing;
  -- Same lock as the CRUD RPC, so quota and staging changes are serialized per author.
  perform 1 from public.author_character_quotas where author_id=p_author_id for update;
  select * into v_existing from public.author_character_media where object_key=p_object_key;
  if found then
    if v_existing.author_id=p_author_id and v_existing.url=p_url and v_existing.kind=p_kind and v_existing.bytes=p_bytes and v_existing.state in ('staged','attached') then
      return jsonb_build_object('ok',true,'url',p_url);
    end if;
    raise exception 'CHARACTER_INVALID_MEDIA';
  end if;
  if (select count(*) from public.author_character_media where author_id=p_author_id and state='staged') >=25 then
    raise exception 'CHARACTER_MEDIA_STAGE_FULL';
  end if;
  insert into public.author_character_media(url,author_id,object_key,kind,bytes) values(p_url,p_author_id,p_object_key,p_kind,p_bytes);
  return jsonb_build_object('ok',true,'url',p_url);
end $$;

create or replace function public.author_character_claim_cleanup_v1(p_limit integer default 50)
returns table(url text,author_id text,object_key text,kind text,lease timestamptz)
language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  return query with candidates as (
    select m.url from public.author_character_media m
    where (m.state='staged' and m.created_at<now()-interval '24 hours')
       or (m.state='retired' and coalesce(m.retired_at,m.created_at)<now()-interval '1 hour' and coalesce(m.cleanup_after,'-infinity'::timestamptz)<=now())
    order by m.created_at,m.url limit least(100,greatest(1,coalesce(p_limit,50)))
    for update skip locked
  ), claimed as (
    update public.author_character_media m set state='retired',character_id=null,
      retired_at=coalesce(m.retired_at,now()),cleanup_after=now()+interval '15 minutes'
    from candidates c where m.url=c.url
    returning m.url,m.author_id,m.object_key,m.kind,m.cleanup_after
  ) select c.url,c.author_id,c.object_key,c.kind,c.cleanup_after from claimed c;
end $$;

create or replace function public.author_character_finish_cleanup_v1(p_url text,p_object_key text,p_lease timestamptz)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  delete from public.author_character_media m where m.url=p_url and m.object_key=p_object_key and m.state='retired' and m.character_id is null and m.cleanup_after=p_lease;
  return found;
end $$;
revoke all on function public.author_character_register_media_v2(text,text,text,text,integer) from public,anon,authenticated;
revoke all on function public.author_character_claim_cleanup_v1(integer) from public,anon,authenticated;
revoke all on function public.author_character_finish_cleanup_v1(text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.author_character_register_media_v2(text,text,text,text,integer) to service_role;
grant execute on function public.author_character_claim_cleanup_v1(integer) to service_role;
grant execute on function public.author_character_finish_cleanup_v1(text,text,timestamptz) to service_role;
commit;
