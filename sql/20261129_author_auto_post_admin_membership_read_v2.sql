begin;

create or replace function public.author_auto_post_admin_detail_v2(p_author uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb; membership jsonb; connections jsonb; sys public.author_auto_post_system%rowtype; m public.author_auto_post_memberships%rowtype; premium boolean;
begin
 if p_author is null then return jsonb_build_object('state','invalid'); end if;
 result:=public.author_auto_post_admin_detail_v1(p_author);
 if result->>'state' is distinct from 'ok' then return result; end if;
 select * into sys from public.author_auto_post_system where id=true;
 if not found then return jsonb_build_object('state','disabled'); end if;
 select * into m from public.author_auto_post_memberships where author_id=p_author;
 premium:=coalesce(m.premium_expires_at>now(),false);
 select coalesce(jsonb_agg(x.value||jsonb_build_object('entitled',e.connection_id is not null,'primary',coalesce((x.value->>'id')::uuid=m.primary_facebook_connection_id,false),'platform_enabled',(x.value->>'platform')=any(sys.enabled_platforms)) order by x.ord),'[]'::jsonb) into connections
 from jsonb_array_elements(result->'connections') with ordinality x(value,ord)
 left join public.author_auto_post_entitled_connections_v1(p_author) e on e.connection_id=(x.value->>'id')::uuid;
 membership:=jsonb_build_object('plan',case when premium then 'premium' else 'free' end,'premium_expires_at',m.premium_expires_at,'primary_facebook_connection_id',m.primary_facebook_connection_id,'remaining_days',case when premium then greatest(0,ceil(extract(epoch from (m.premium_expires_at-now()))/86400)::integer) else 0 end,'facebook_limit',case when premium then sys.premium_facebook_limit else 1 end);
 return result||jsonb_build_object('membership',membership,'connections',connections);
end;
$$;

create or replace function public.author_auto_post_admin_purchase_history_v1(p_author uuid default null,p_product text default 'all',p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
 if p_page is null or p_page not between 1 and 100000 or p_product is null or p_product not in ('all','premium','credits') then return jsonb_build_object('state','invalid'); end if;
 with matched as (
  select p.author_id,p.request_id,p.product,p.diamonds_spent,p.units,p.premium_expires_at,p.created_at from public.author_auto_post_purchases p where (p_author is null or p.author_id=p_author) and (p_product='all' or p.product=p_product)
 ), page_rows as materialized (
  select * from matched order by created_at desc,author_id,request_id desc limit 10 offset ((p_page-1)::bigint*10)
 ), items as (
  select p.*,a.page_name,a.page_username from page_rows p left join public.author_pages a on a.id=p.author_id
 ) select jsonb_build_object('state','ok','page',p_page,'page_size',10,'total',(select count(*) from matched),'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at desc,i.author_id,i.request_id desc) from items i),'[]'::jsonb)) into result;
 return result;
end;
$$;
revoke all on function public.author_auto_post_admin_detail_v2(uuid),public.author_auto_post_admin_purchase_history_v1(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.author_auto_post_admin_detail_v2(uuid),public.author_auto_post_admin_purchase_history_v1(uuid,text,integer) to service_role;
commit;
