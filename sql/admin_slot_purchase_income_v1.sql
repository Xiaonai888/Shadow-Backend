begin;

create or replace function public.get_admin_slot_purchase_income_v1(
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_product text default 'character',
  p_q text default '',
  p_page integer default 1,
  p_summary_only boolean default false
) returns jsonb
language plpgsql stable security invoker
set search_path = public, pg_temp
as $$
declare
  v_summary jsonb;
  v_items jsonb := '[]'::jsonb;
  v_total bigint := 0;
  v_q text := lower(btrim(coalesce(p_q,'')));
begin
  if p_product is null or p_product not in ('character','family','member')
    or p_page is null or p_page not between 1 and 100000
    or length(v_q)>128 or p_summary_only is null
    or (p_from is not null and p_to is not null and p_from>=p_to) then
    return jsonb_build_object('state','invalid');
  end if;

  with totals as (
    select 'character'::text as product, count(*) as purchases,
      coalesce(sum(quantity),0) as slots, coalesce(sum(total_diamonds),0) as diamonds
    from public.author_character_slot_purchases
    where (p_from is null or created_at>=p_from) and (p_to is null or created_at<p_to)
    union all
    select case kind when 'structure' then 'family' else 'member' end,
      count(*),count(*),coalesce(sum(price),0)
    from public.character_relationship_purchases
    where kind in ('structure','member')
      and (p_from is null or created_at>=p_from) and (p_to is null or created_at<p_to)
    group by kind
  ), categories as (
    select p.product,coalesce(t.purchases,0) as purchases,
      coalesce(t.slots,0) as slots,coalesce(t.diamonds,0) as diamonds
    from (values ('character'),('family'),('member')) p(product)
    left join totals t using(product)
  )
  select jsonb_build_object(
    'purchases',sum(purchases),'slots',sum(slots),'diamonds',sum(diamonds),
    'products',jsonb_object_agg(product,jsonb_build_object('purchases',purchases,'slots',slots,'diamonds',diamonds))
  ) into v_summary from categories;

  if not p_summary_only then
    with ledger as (
      select id,author_id,reader_user_id,request_id,null::uuid as structure_id,
        quantity,unit_price_diamonds,total_diamonds::bigint as diamonds,
        diamond_balance_before as balance_before,diamond_balance_after as balance_after,created_at
      from public.author_character_slot_purchases
      where p_product='character'
        and (p_from is null or created_at>=p_from) and (p_to is null or created_at<p_to)
      union all
      select id,author_id,reader_user_id,request_id,structure_id,1,price,price::bigint,
        balance_before,balance_after,created_at
      from public.character_relationship_purchases
      where kind=case p_product when 'family' then 'structure' when 'member' then 'member' else null end
        and (p_from is null or created_at>=p_from) and (p_to is null or created_at<p_to)
    ), filtered as materialized (
      select l.*,coalesce(u.name,'') as buyer_name,coalesce(u.username,'') as buyer_username
      from ledger l left join public.users u on u.id::text=l.reader_user_id
      where v_q='' or strpos(lower(l.reader_user_id),v_q)>0
        or strpos(lower(coalesce(u.name,'')),v_q)>0
        or strpos(lower(coalesce(u.username,'')),v_q)>0
    ), page_rows as (
      select * from filtered order by created_at desc,id desc
      offset (p_page-1)*10 limit 10
    )
    select (select count(*) from filtered),coalesce(jsonb_agg(
      to_jsonb(r)||jsonb_build_object('product',p_product) order by r.created_at desc,r.id desc
    ),'[]'::jsonb) into v_total,v_items from page_rows r;
  end if;

  return jsonb_build_object('state','ok','summary',v_summary,'items',v_items,
    'total',v_total,'page',p_page,'page_size',10);
end;
$$;
revoke all on function public.get_admin_slot_purchase_income_v1(timestamptz,timestamptz,text,text,integer,boolean) from public,anon,authenticated;
grant execute on function public.get_admin_slot_purchase_income_v1(timestamptz,timestamptz,text,text,integer,boolean) to service_role;
commit;
