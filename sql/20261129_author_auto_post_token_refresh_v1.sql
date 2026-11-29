begin;
set local lock_timeout='5s';
create table if not exists public.author_auto_post_refresh_leases (
 connection_id uuid primary key references public.social_media_connections(id) on delete cascade,
 lease_id uuid not null,
 connection_revision timestamptz not null,
 lease_until timestamptz not null
);
alter table public.author_auto_post_refresh_leases enable row level security;
revoke all on public.author_auto_post_refresh_leases from public,anon,authenticated;
grant select,insert,update,delete on public.author_auto_post_refresh_leases to service_role;
create index if not exists author_auto_post_refresh_due_idx on public.social_media_connections(platform,token_expires_at,id) where owner_type='author' and status='connected' and platform in ('threads','tiktok');
create or replace function public.author_auto_post_refresh_claim_v1()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare x record; c public.social_media_connections%rowtype; l public.author_auto_post_refresh_leases%rowtype; r public.author_auto_post_tiktok_refresh%rowtype; key uuid;
begin
 for x in select sc.id,a.id as author_id from public.social_media_connections sc join public.author_pages a on a.id::text=sc.owner_id join public.author_auto_post_memberships m on m.author_id=a.id left join public.author_auto_post_refresh_leases q on q.connection_id=sc.id
 where sc.owner_type='author' and sc.status='connected' and sc.platform in ('threads','tiktok') and sc.token_expires_at is not null and sc.token_expires_at<=now()+(case when sc.platform='threads' then interval '5 days' else interval '20 minutes' end)
 and a.status='active' and m.premium_expires_at>now() and exists(select 1 from public.author_auto_post_system s where s.id=true and s.enabled and sc.platform=any(s.enabled_platforms))
 and not exists(select 1 from public.author_auto_post_settings s where s.author_id=a.id and s.suspended_at is not null and (s.suspended_until is null or s.suspended_until>now()))
 and (q.connection_id is null or q.connection_revision<>sc.updated_at or q.lease_until<=now())
 order by sc.token_expires_at,sc.id limit 10 loop
  if not pg_try_advisory_xact_lock(hashtextextended('author_auto_post:'||x.author_id::text,0)) then continue; end if;
  select * into c from public.social_media_connections where id=x.id and owner_type='author' and status='connected' and platform in ('threads','tiktok') and token_expires_at<=clock_timestamp()+(case when platform='threads' then interval '5 days' else interval '20 minutes' end) for update;
  if not found then continue; end if;
  if exists(select 1 from public.author_auto_post_groups where author_id=x.author_id and status='publishing') then continue; end if;
  select * into l from public.author_auto_post_refresh_leases where connection_id=c.id for update;
  if found and l.connection_revision=c.updated_at then
   if l.lease_until>clock_timestamp() then continue; end if;
   update public.social_media_connections set status='reauth_required',updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') where id=c.id;
   delete from public.author_auto_post_refresh_leases where connection_id=c.id;
   return jsonb_build_object('state','reauth_required','connection_id',c.id,'reason','AUTHOR_AUTO_POST_REFRESH_LEASE_EXPIRED');
  end if;
  if c.platform='tiktok' then
   select * into r from public.author_auto_post_tiktok_refresh where connection_id=c.id;
   if not found or r.refresh_expires_at<=clock_timestamp() then
    update public.social_media_connections set status='reauth_required',updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') where id=c.id;
    delete from public.author_auto_post_refresh_leases where connection_id=c.id;
    return jsonb_build_object('state','reauth_required','connection_id',c.id,'reason','AUTHOR_AUTO_POST_REFRESH_TOKEN_EXPIRED');
   end if;
  elsif c.token_expires_at<=clock_timestamp() then
   update public.social_media_connections set status='reauth_required',updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') where id=c.id;
   delete from public.author_auto_post_refresh_leases where connection_id=c.id;
   return jsonb_build_object('state','reauth_required','connection_id',c.id,'reason','AUTHOR_AUTO_POST_REFRESH_TOKEN_EXPIRED');
  end if;
  key:=gen_random_uuid();
  insert into public.author_auto_post_refresh_leases(connection_id,lease_id,connection_revision,lease_until) values(c.id,key,c.updated_at,clock_timestamp()+interval '5 minutes') on conflict(connection_id) do update set lease_id=excluded.lease_id,connection_revision=excluded.connection_revision,lease_until=excluded.lease_until;
  return jsonb_build_object('state','claimed','connection_id',c.id,'author_id',x.author_id,'platform',c.platform,'external_id',c.external_id,'lease_id',key,'revision',c.updated_at,'token_ciphertext',c.token_ciphertext,'refresh_ciphertext',case when c.platform='tiktok' then r.refresh_ciphertext else null end);
 end loop;
 return jsonb_build_object('state','idle');
end; $$;
create or replace function public.author_auto_post_refresh_finish_v1(p_connection uuid,p_lease uuid,p_cipher text,p_expires timestamptz,p_refresh_cipher text,p_refresh_expires timestamptz,p_reauth boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a uuid; c public.social_media_connections%rowtype; l public.author_auto_post_refresh_leases%rowtype;
begin
 if p_connection is null or p_lease is null or p_reauth is null then return jsonb_build_object('state','invalid'); end if;
 select ap.id into a from public.social_media_connections sc join public.author_pages ap on ap.id::text=sc.owner_id where sc.id=p_connection and sc.owner_type='author' and sc.platform in ('threads','tiktok');
 if not found then return jsonb_build_object('state','conflict'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||a::text,0));
 select * into c from public.social_media_connections where id=p_connection and owner_type='author' and status='connected' for update;
 if not found then return jsonb_build_object('state','conflict'); end if;
 select * into l from public.author_auto_post_refresh_leases where connection_id=c.id and lease_id=p_lease and lease_until>clock_timestamp() and connection_revision=c.updated_at for update;
 if not found then return jsonb_build_object('state','conflict'); end if;
 if p_reauth then
  if p_cipher is not null or p_expires is not null or p_refresh_cipher is not null or p_refresh_expires is not null then return jsonb_build_object('state','invalid'); end if;
  update public.social_media_connections set status='reauth_required',updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') where id=c.id;
 else
  if p_cipher is null or char_length(p_cipher)>100000 or p_cipher !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or p_expires is null or p_expires<=clock_timestamp()+(case when c.platform='threads' then interval '5 days' else interval '20 minutes' end) then return jsonb_build_object('state','invalid'); end if;
  if c.platform='tiktok' then
   if p_refresh_cipher is null or char_length(p_refresh_cipher)>100000 or p_refresh_cipher !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or p_refresh_expires is null or p_refresh_expires<=clock_timestamp() then return jsonb_build_object('state','invalid'); end if;
   update public.author_auto_post_tiktok_refresh set refresh_ciphertext=p_refresh_cipher,refresh_expires_at=p_refresh_expires,updated_at=clock_timestamp() where connection_id=c.id;
   if not found then return jsonb_build_object('state','conflict'); end if;
  elsif p_refresh_cipher is not null or p_refresh_expires is not null then return jsonb_build_object('state','invalid'); end if;
  update public.social_media_connections set token_ciphertext=p_cipher,token_expires_at=p_expires,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') where id=c.id;
 end if;
 delete from public.author_auto_post_refresh_leases where connection_id=c.id;
 return jsonb_build_object('state','ok','connection_id',c.id,'status',case when p_reauth then 'reauth_required' else 'connected' end);
end; $$;
revoke all on function public.author_auto_post_refresh_claim_v1(),public.author_auto_post_refresh_finish_v1(uuid,uuid,text,timestamptz,text,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.author_auto_post_refresh_claim_v1(),public.author_auto_post_refresh_finish_v1(uuid,uuid,text,timestamptz,text,timestamptz,boolean) to service_role;
commit;
