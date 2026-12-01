-- Author Auto Post only. Existing connections, membership, wallet and history are retained.
-- Apply together with the two backend service replacements, with author worker paused.
begin;
set local lock_timeout='5s';

-- Keep the Author platform rollout reversible, and reject accidental re-enabling
-- from the existing admin settings API while the other platforms are Coming soon.
update public.author_auto_post_system
set enabled_platforms=array['telegram']::text[],
    updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond')
where id=true and enabled_platforms is distinct from array['telegram']::text[];
alter table public.author_auto_post_system drop constraint if exists author_auto_post_telegram_only_release_v1;
alter table public.author_auto_post_system add constraint author_auto_post_telegram_only_release_v1
check (enabled_platforms <@ array['telegram']::text[]);

-- Shared by scheduler, enqueue, claim, dispatch guard and membership read.
create or replace function public.author_auto_post_entitled_connections_v1(p_author uuid)
returns table(connection_id uuid,platform text) language sql stable security invoker set search_path='' as $$
 select c.id,c.platform
 from public.social_media_connections c
 where c.owner_type='author' and c.owner_id=p_author::text
   and c.platform='telegram' and c.status<>'revoked'
 order by c.created_at,c.id limit 1;
$$;

create or replace function public.author_auto_post_membership_v1(p_user_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare a uuid; m public.author_auto_post_memberships%rowtype; sys public.author_auto_post_system%rowtype; premium boolean; primary_id uuid; connections jsonb;
begin
 select id into a from public.author_pages where user_id=p_user_id and status='active';
 if not found then return jsonb_build_object('state','not_found'); end if;
 select * into m from public.author_auto_post_memberships where author_id=a;
 select * into sys from public.author_auto_post_system where id=true;
 if not found then return jsonb_build_object('state','disabled'); end if;
 premium:=coalesce(m.premium_expires_at>now(),false);
 primary_id:=m.primary_facebook_connection_id;
 if primary_id is null then select c.id into primary_id from public.social_media_connections c where c.owner_type='author' and c.owner_id=a::text and c.platform='facebook' and c.status<>'revoked' order by c.created_at,c.id limit 1; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'platform',c.platform,'display_name',c.display_name,'external_id',c.external_id,'status',c.status,'primary',coalesce(c.id=primary_id,false),'entitled',e.connection_id is not null,'platform_enabled',c.platform=any(sys.enabled_platforms),'paused',c.author_paused or c.author_admin_paused,'expires_at',c.token_expires_at) order by c.platform,c.created_at,c.id),'[]'::jsonb) into connections
 from public.social_media_connections c left join public.author_auto_post_entitled_connections_v1(a) e on e.connection_id=c.id
 where c.owner_type='author' and c.owner_id=a::text and c.status<>'revoked';
 return jsonb_build_object('state','ok','author_id',a,'plan',case when premium then 'premium' else 'free' end,'premium_expires_at',m.premium_expires_at,'server_time',now(),'primary_facebook_connection_id',primary_id,'facebook_limit',case when premium then sys.premium_facebook_limit else 1 end,'allowed_platforms',array['telegram']::text[],'premium_offer',jsonb_build_object('diamonds',sys.premium_diamonds,'days',sys.premium_days,'facebook_limit',sys.premium_facebook_limit),'credit_offer',jsonb_build_object('diamonds',sys.package_diamonds,'credits',sys.package_credits),'connections',connections);
end;
$$;

-- Managed Telegram start/confirm and other_save RPC both call this access function.
create or replace function public.author_auto_post_other_access_v1(p_user uuid,p_platform text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare a uuid;
begin
 if p_user is null or p_platform is null or p_platform not in ('telegram','instagram','threads','tiktok') then return jsonb_build_object('state','invalid'); end if;
 select id into a from public.author_pages where user_id=p_user and status='active';
 if not found then return jsonb_build_object('state','not_found'); end if;
 if p_platform<>'telegram' then return jsonb_build_object('state','disabled'); end if;
 if not exists(select 1 from public.author_auto_post_system where id=true and enabled and p_platform=any(enabled_platforms)) then return jsonb_build_object('state','disabled'); end if;
 if exists(select 1 from public.author_auto_post_settings where author_id=a and suspended_at is not null and (suspended_until is null or suspended_until>now())) then return jsonb_build_object('state','suspended'); end if;
 return jsonb_build_object('state','ok','author_id',a);
end;
$$;

-- Preserve the current trigger and one-connection limit, but make Telegram free.
-- Do not alter admin-owned connections or prevent revocation of old connections.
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
 if total>=1 then raise exception 'AUTHOR_AUTO_POST_CONNECTION_LIMIT'; end if;
 return new;
end;
$$;

-- Block new Premium purchases before the wallet debit, not just in the UI.
-- Existing successful request IDs can still be retried safely (no duplicate debit).
create or replace function public.author_auto_post_purchase_v1(p_user_id uuid,p_request uuid,p_product text,p_expected_diamonds integer,p_expected_units integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a uuid; sys public.author_auto_post_system%rowtype; prior public.author_auto_post_purchases%rowtype; price integer; units_count integer; balance_after bigint; expiry timestamptz; stamp timestamptz;
begin
 if p_user_id is null or p_request is null or p_product is null or p_product not in ('premium','credits') or p_expected_diamonds is null or p_expected_diamonds<=0 or p_expected_units is null or p_expected_units<=0 then return jsonb_build_object('state','invalid'); end if;
 select id into a from public.author_pages where user_id=p_user_id and status='active';
 if not found then return jsonb_build_object('state','not_found'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||a::text,0));
 perform 1 from public.author_pages where id=a and user_id=p_user_id and status='active' for share;
 if not found then return jsonb_build_object('state','not_found'); end if;
 select * into prior from public.author_auto_post_purchases where author_id=a and request_id=p_request;
 if found then
  if prior.user_id<>p_user_id or prior.product<>p_product or prior.diamonds_spent<>p_expected_diamonds or prior.units<>p_expected_units then return jsonb_build_object('state','conflict'); end if;
  return jsonb_build_object('state','ok','duplicate',true,'purchase',to_jsonb(prior));
 end if;
 if p_product='premium' then return jsonb_build_object('state','disabled'); end if;
 select * into sys from public.author_auto_post_system where id=true for share;
 if not found or not sys.enabled then return jsonb_build_object('state','disabled'); end if;
 if exists(select 1 from public.author_auto_post_settings where author_id=a and suspended_at is not null and (suspended_until is null or suspended_until>now())) then return jsonb_build_object('state','suspended'); end if;
 price:=case when p_product='premium' then sys.premium_diamonds else sys.package_diamonds end;
 units_count:=case when p_product='premium' then sys.premium_days else sys.package_credits end;
 if price<>p_expected_diamonds or units_count<>p_expected_units then return jsonb_build_object('state','price_changed','diamonds',price,'units',units_count); end if;
 update public.user_wallets set diamond_balance=diamond_balance-price,updated_at=clock_timestamp()
 where user_id=p_user_id and diamond_balance>=price returning diamond_balance::bigint into balance_after;
 if not found then return jsonb_build_object('state','insufficient_diamonds'); end if;
 stamp:=clock_timestamp();
 if p_product='premium' then
  insert into public.author_auto_post_memberships(author_id,premium_expires_at,updated_at)
  values(a,stamp+units_count*interval '24 hours',stamp)
  on conflict(author_id) do update set premium_expires_at=greatest(coalesce(author_auto_post_memberships.premium_expires_at,stamp),stamp)+units_count*interval '24 hours',updated_at=stamp
  returning premium_expires_at into expiry;
 else
  insert into public.author_auto_post_credit_balances(author_id,available,updated_at) values(a,units_count,stamp)
  on conflict(author_id) do update set available=author_auto_post_credit_balances.available+excluded.available,updated_at=stamp;
  insert into public.author_auto_post_credit_ledger(author_id,operation_key,operation,credit_delta,diamonds_spent,credit_source)
  values(a,'purchase:'||p_request::text,'purchase',units_count,price,'purchased');
 end if;
 insert into public.author_auto_post_purchases(author_id,user_id,request_id,product,diamonds_spent,units,premium_expires_at,wallet_balance_after,created_at)
 values(a,p_user_id,p_request,p_product,price,units_count,expiry,balance_after,stamp) returning * into prior;
 return jsonb_build_object('state','ok','duplicate',false,'purchase',to_jsonb(prior));
end;
$$;

revoke all on function public.author_auto_post_entitled_connections_v1(uuid),public.author_auto_post_membership_v1(uuid),public.author_auto_post_other_access_v1(uuid,text),public.author_auto_post_purchase_v1(uuid,uuid,text,integer,integer) from public,anon,authenticated;
grant execute on function public.author_auto_post_entitled_connections_v1(uuid),public.author_auto_post_membership_v1(uuid),public.author_auto_post_other_access_v1(uuid,text),public.author_auto_post_purchase_v1(uuid,uuid,text,integer,integer) to service_role;
commit;
