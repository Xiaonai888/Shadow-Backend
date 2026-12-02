-- Author Auto Post: allow two Telegram destinations, total, regardless of chat type.
-- Apply with worker paused, after the 20261201 Telegram Free migration.
begin;
set local lock_timeout='5s';
lock table public.social_media_connections in share row exclusive mode;
-- Preserve the old one-per-platform rule for non-Telegram destinations.
create unique index if not exists author_social_one_non_facebook_non_telegram_v3
 on public.social_media_connections(owner_id,platform)
 where owner_type='author' and platform not in ('facebook','telegram') and status<>'revoked';
drop index if exists public.author_social_one_non_facebook_v2;
create or replace function public.author_auto_post_entitled_connections_v1(p_author uuid)
returns table(connection_id uuid,platform text) language sql stable security invoker set search_path='' as $$
 select c.id,c.platform
 from public.social_media_connections c
 where c.owner_type='author' and c.owner_id=p_author::text
   and c.platform='telegram' and c.status<>'revoked'
 order by c.created_at,c.id limit 2;
$$;

create or replace function public.author_auto_post_connection_cap_v2()
returns trigger language plpgsql security invoker set search_path='' as $$
declare a uuid; total integer;
begin
 if new.owner_type<>'author' or new.status='revoked' then return new; end if;
 if tg_op='UPDATE' then
  if old.owner_type=new.owner_type and old.owner_id=new.owner_id and old.platform=new.platform and old.external_id=new.external_id and old.status<>'revoked' then return new; end if;
 end if;
 if new.platform<>'telegram' then raise exception 'AUTHOR_AUTO_POST_PLATFORM_DISABLED'; end if;
 a:=new.owner_id::uuid;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||a::text,0));
 if not exists(select 1 from public.author_pages where id=a and status='active') then raise exception 'AUTHOR_AUTO_POST_AUTHOR_INVALID'; end if;
 if not exists(select 1 from public.author_auto_post_system where id=true) then raise exception 'AUTHOR_AUTO_POST_SYSTEM_MISSING'; end if;
 select count(*) into total from public.social_media_connections c where c.owner_type='author' and c.owner_id=new.owner_id and c.platform=new.platform and c.status<>'revoked' and c.id<>new.id;
 if total>=2 then raise exception 'AUTHOR_AUTO_POST_CONNECTION_LIMIT'; end if;
 return new;
end;
$$;

-- Replace the single-destination save check with a per-author two-destination cap.
create or replace function public.author_auto_post_other_save_v1(p_user uuid,p_author uuid,p_platform text,p_external text,p_name text,p_cipher text,p_expires timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare access jsonb; cid uuid; existing public.social_media_connections%rowtype;
begin
 if p_user is null or p_author is null or p_platform is null or p_platform not in ('telegram','instagram','threads','tiktok') or p_external is null or not (case p_platform when 'telegram' then p_external ~ '^-[1-9][0-9]{0,19}$' when 'tiktok' then p_external ~ '^[A-Za-z0-9_-]{1,128}$' else p_external ~ '^[0-9]{1,40}$' end) or p_name is null or char_length(p_name)>300 or char_length(trim(p_name))<1 or p_cipher is null or char_length(p_cipher)>100000 or p_cipher !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or (p_platform='telegram' and p_expires is not null) or (p_platform<>'telegram' and (p_expires is null or p_expires<=clock_timestamp())) then return jsonb_build_object('state','invalid'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||p_author::text,0));
 access:=public.author_auto_post_other_access_v1(p_user,p_platform);
 if access->>'state'<>'ok' then return access; end if;
 if access->>'author_id'<>p_author::text then return jsonb_build_object('state','not_found'); end if;
 if p_platform='telegram' then
  perform pg_advisory_xact_lock(hashtextextended('author_auto_post_telegram_chat:'||p_external,0));
  if exists(select 1 from public.social_media_connections where owner_type='author' and owner_id<>p_author::text and platform='telegram' and external_id=p_external and status<>'revoked') then return jsonb_build_object('state','conflict'); end if;
  if exists(select 1 from public.social_media_connections where owner_type='author' and owner_id=p_author::text and platform='telegram' and external_id=p_external and status<>'revoked') then
   -- Reconnection refreshes the existing row; it never consumes another slot.
   null;
  elsif (select count(*) from public.social_media_connections where owner_type='author' and owner_id=p_author::text and platform='telegram' and status<>'revoked')>=2 then
   return jsonb_build_object('state','conflict');
  end if;
 else
  select * into existing from public.social_media_connections where owner_type='author' and owner_id=p_author::text and platform=p_platform and status<>'revoked' for update;
  if found and existing.external_id<>p_external then return jsonb_build_object('state','conflict'); end if;
 end if;
 -- Update an existing active row directly, avoiding the BEFORE INSERT cap trigger.
 update public.social_media_connections set display_name=trim(p_name),token_ciphertext=p_cipher,token_expires_at=p_expires,status='connected',oauth_refresh_after=null,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond')
 where owner_type='author' and owner_id=p_author::text and platform=p_platform and external_id=p_external and status<>'revoked' returning id into cid;
 if found then return jsonb_build_object('state','ok','connection_id',cid); end if;
 insert into public.social_media_connections as c(owner_type,owner_id,platform,external_id,display_name,token_ciphertext,token_expires_at,status,updated_at)
 values('author',p_author::text,p_platform,p_external,trim(p_name),p_cipher,p_expires,'connected',clock_timestamp())
 on conflict(owner_type,owner_id,platform,external_id) do update set display_name=excluded.display_name,token_ciphertext=excluded.token_ciphertext,token_expires_at=excluded.token_expires_at,status='connected',oauth_refresh_after=null,updated_at=greatest(clock_timestamp(),c.updated_at+interval '1 microsecond') returning id into cid;
 return jsonb_build_object('state','ok','connection_id',cid);
end;
$$;
revoke all on function public.author_auto_post_entitled_connections_v1(uuid),public.author_auto_post_other_save_v1(uuid,uuid,text,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.author_auto_post_entitled_connections_v1(uuid),public.author_auto_post_other_save_v1(uuid,uuid,text,text,text,text,timestamptz) to service_role;
commit;
