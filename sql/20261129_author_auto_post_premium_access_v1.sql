begin;

create or replace function public.author_auto_post_entitled_connections_v1(p_author uuid)
returns table(connection_id uuid,platform text) language sql stable security invoker set search_path='' as $$
with membership as (
 select coalesce(m.premium_expires_at>now(),false) as premium,m.primary_facebook_connection_id as primary_id,sys.premium_facebook_limit
 from public.author_auto_post_system sys left join public.author_auto_post_memberships m on m.author_id=p_author where sys.id=true
), ranked as (
 select c.id,c.platform,m.premium,m.primary_id,m.premium_facebook_limit,
 row_number() over(partition by c.platform order by (c.id=m.primary_id) desc nulls last,c.created_at,c.id) as rank
 from public.social_media_connections c cross join membership m
 where c.owner_type='author' and c.owner_id=p_author::text and c.status<>'revoked'
)
select id,ranked.platform from ranked where
 (ranked.platform='facebook' and ((premium and rank<=premium_facebook_limit) or (not premium and ((primary_id is not null and id=primary_id) or (primary_id is null and rank=1)))))
 or (premium and ranked.platform in ('telegram','instagram','tiktok','threads') and rank=1);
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
 return jsonb_build_object('state','ok','author_id',a,'plan',case when premium then 'premium' else 'free' end,'premium_expires_at',m.premium_expires_at,'server_time',now(),'primary_facebook_connection_id',primary_id,'facebook_limit',case when premium then sys.premium_facebook_limit else 1 end,'allowed_platforms',case when premium then array['facebook','telegram','instagram','tiktok','threads']::text[] else array['facebook']::text[] end,'premium_offer',jsonb_build_object('diamonds',sys.premium_diamonds,'days',sys.premium_days,'facebook_limit',sys.premium_facebook_limit),'credit_offer',jsonb_build_object('diamonds',sys.package_diamonds,'credits',sys.package_credits),'connections',connections);
end;
$$;

create or replace function public.author_auto_post_set_primary_v1(p_user_id uuid,p_connection uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare a uuid;
begin
 if p_user_id is null or p_connection is null then return jsonb_build_object('state','invalid'); end if;
 select id into a from public.author_pages where user_id=p_user_id and status='active';
 if not found then return jsonb_build_object('state','not_found'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||a::text,0));
 if not exists(select 1 from public.social_media_connections where id=p_connection and owner_type='author' and owner_id=a::text and platform='facebook' and status<>'revoked') then return jsonb_build_object('state','not_found'); end if;
 insert into public.author_auto_post_memberships(author_id,primary_facebook_connection_id,updated_at) values(a,p_connection,clock_timestamp())
 on conflict(author_id) do update set primary_facebook_connection_id=excluded.primary_facebook_connection_id,updated_at=excluded.updated_at;
 return jsonb_build_object('state','ok','primary_facebook_connection_id',p_connection);
end;
$$;

revoke all on function public.author_auto_post_entitled_connections_v1(uuid),public.author_auto_post_membership_v1(uuid),public.author_auto_post_set_primary_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.author_auto_post_entitled_connections_v1(uuid),public.author_auto_post_membership_v1(uuid),public.author_auto_post_set_primary_v1(uuid,uuid) to service_role;
commit;
