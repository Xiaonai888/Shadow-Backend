begin;

create or replace function public.get_admin_auto_post_income_v1(
 p_from timestamptz default null,
 p_to timestamptz default null,
 p_product text default 'premium',
 p_q text default '',
 p_page integer default 1,
 p_summary_only boolean default false
)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb; q text:=lower(trim(coalesce(p_q,'')));
begin
 if p_product is null or p_product not in ('premium','credits') or p_page is null or p_page not between 1 and 100000 or p_summary_only is null or char_length(q)>128 or (p_from is not null and p_to is not null and p_to<=p_from) then
  return jsonb_build_object('state','invalid');
 end if;
 with matched as materialized (
  select p.author_id,p.user_id,p.request_id,p.product,p.diamonds_spent,p.units,p.premium_expires_at,p.created_at
  from public.author_auto_post_purchases p
  where (p_from is null or p.created_at>=p_from) and (p_to is null or p.created_at<p_to)
  and (q='' or p.user_id::text=q or p.author_id::text=q or exists(select 1 from public.author_pages a where a.id=p.author_id and (strpos(lower(coalesce(a.page_name,'')),q)>0 or strpos(lower(coalesce(a.page_username,'')),ltrim(q,'@'))>0 and ltrim(q,'@')<>'')) or exists(select 1 from public.users u where u.id=p.user_id and (strpos(lower(coalesce(u.name,'')),q)>0 or strpos(lower(coalesce(u.username,'')),ltrim(q,'@'))>0 and ltrim(q,'@')<>'')))
 ), totals as (
  select count(*) as purchases,coalesce(sum(diamonds_spent),0) as diamonds,
  count(*) filter(where product='premium') as premium_purchases,coalesce(sum(diamonds_spent) filter(where product='premium'),0) as premium_diamonds,
  count(*) filter(where product='credits') as credit_purchases,coalesce(sum(diamonds_spent) filter(where product='credits'),0) as credit_diamonds,
  count(*) filter(where product=p_product) as selected_count
  from matched
 ), page_rows as (
  select * from matched where not p_summary_only and product=p_product
  order by created_at desc,author_id,request_id desc limit 10 offset ((p_page-1)::bigint*10)
 ), details as (
  select p.*,a.page_name,a.page_username,u.name as buyer_name,u.username as buyer_username
  from page_rows p left join public.author_pages a on a.id=p.author_id left join public.users u on u.id=p.user_id
 )
 select jsonb_build_object('state','ok','summary',jsonb_build_object('purchases',t.purchases,'diamonds',t.diamonds,'premium_purchases',t.premium_purchases,'premium_diamonds',t.premium_diamonds,'credit_purchases',t.credit_purchases,'credit_diamonds',t.credit_diamonds),'page',p_page,'page_size',10,'total',t.selected_count,'items',coalesce((select jsonb_agg(to_jsonb(d) order by d.created_at desc,d.author_id,d.request_id desc) from details d),'[]'::jsonb)) into result from totals t;
 return result;
end;
$$;
revoke all on function public.get_admin_auto_post_income_v1(timestamptz,timestamptz,text,text,integer,boolean) from public,anon,authenticated;
grant execute on function public.get_admin_auto_post_income_v1(timestamptz,timestamptz,text,text,integer,boolean) to service_role;
commit;
