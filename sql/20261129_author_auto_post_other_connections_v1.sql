begin;
set local lock_timeout='5s';
alter table public.social_media_connections drop constraint if exists social_media_connections_platform_check;
alter table public.social_media_connections add constraint social_media_connections_platform_check check(platform in ('facebook','instagram','threads') or (owner_type='author' and platform in ('telegram','tiktok')));
alter table public.social_media_connections drop constraint if exists social_media_connections_external_id_check;
alter table public.social_media_connections add constraint social_media_connections_external_id_check check(case platform when 'telegram' then external_id ~ '^-[1-9][0-9]{0,19}$' when 'tiktok' then external_id ~ '^[A-Za-z0-9_-]{1,128}$' else external_id ~ '^[0-9]{1,40}$' end);

create or replace function public.author_auto_post_other_access_v1(p_user uuid,p_platform text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare a uuid;
begin
 if p_user is null or p_platform is null or p_platform not in ('telegram','instagram','threads','tiktok') then return jsonb_build_object('state','invalid'); end if;
 select id into a from public.author_pages where user_id=p_user and status='active';
 if not found then return jsonb_build_object('state','not_found'); end if;
 if not exists(select 1 from public.author_auto_post_system where id=true and enabled and p_platform=any(enabled_platforms)) then return jsonb_build_object('state','disabled'); end if;
 if exists(select 1 from public.author_auto_post_settings where author_id=a and suspended_at is not null and (suspended_until is null or suspended_until>now())) then return jsonb_build_object('state','suspended'); end if;
 if not exists(select 1 from public.author_auto_post_memberships where author_id=a and premium_expires_at>now()) then return jsonb_build_object('state','premium_required'); end if;
 return jsonb_build_object('state','ok','author_id',a);
end;
$$;

create or replace function public.author_auto_post_other_save_v1(p_user uuid,p_author uuid,p_platform text,p_external text,p_name text,p_cipher text,p_expires timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare access jsonb; cid uuid; existing public.social_media_connections%rowtype;
begin
 if p_user is null or p_author is null or p_platform is null or p_platform not in ('telegram','instagram','threads','tiktok') or p_external is null or not (case p_platform when 'telegram' then p_external ~ '^-[1-9][0-9]{0,19}$' when 'tiktok' then p_external ~ '^[A-Za-z0-9_-]{1,128}$' else p_external ~ '^[0-9]{1,40}$' end) or p_name is null or char_length(p_name)>300 or char_length(trim(p_name))<1 or p_cipher is null or char_length(p_cipher)>100000 or p_cipher !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or (p_platform='telegram' and p_expires is not null) or (p_platform<>'telegram' and (p_expires is null or p_expires<=clock_timestamp())) then return jsonb_build_object('state','invalid'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||p_author::text,0));
 access:=public.author_auto_post_other_access_v1(p_user,p_platform);
 if access->>'state'<>'ok' then return access; end if;
 if access->>'author_id'<>p_author::text then return jsonb_build_object('state','not_found'); end if;
 select * into existing from public.social_media_connections where owner_type='author' and owner_id=p_author::text and platform=p_platform and status<>'revoked' for update;
 if found and existing.external_id<>p_external then return jsonb_build_object('state','conflict'); end if;
 insert into public.social_media_connections as c(owner_type,owner_id,platform,external_id,display_name,token_ciphertext,token_expires_at,status,updated_at)
 values('author',p_author::text,p_platform,p_external,trim(p_name),p_cipher,p_expires,'connected',clock_timestamp())
 on conflict(owner_type,owner_id,platform,external_id) do update set display_name=excluded.display_name,token_ciphertext=excluded.token_ciphertext,token_expires_at=excluded.token_expires_at,status='connected',oauth_refresh_after=null,updated_at=greatest(clock_timestamp(),c.updated_at+interval '1 microsecond') returning id into cid;
 return jsonb_build_object('state','ok','connection_id',cid);
end;
$$;
revoke all on function public.author_auto_post_other_access_v1(uuid,text),public.author_auto_post_other_save_v1(uuid,uuid,text,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.author_auto_post_other_access_v1(uuid,text),public.author_auto_post_other_save_v1(uuid,uuid,text,text,text,text,timestamptz) to service_role;
commit;
