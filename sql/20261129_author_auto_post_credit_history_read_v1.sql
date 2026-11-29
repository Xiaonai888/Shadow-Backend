begin;

create or replace function public.author_auto_post_credit_history_v1(p_user_id uuid,p_page integer default 1,p_kind text default 'purchases')
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare a uuid; items jsonb; total bigint; off bigint;
begin
 if p_user_id is null or p_page is null or p_page not between 1 and 100000 or p_kind is null or p_kind not in ('purchases','usage') then return jsonb_build_object('state','invalid'); end if;
 select id into a from public.author_pages where user_id=p_user_id and status='active';
 if not found then return jsonb_build_object('state','not_found'); end if;
 off:=(p_page-1)::bigint*10;
 if p_kind='purchases' then
  select count(*) into total from public.author_auto_post_purchases where author_id=a and user_id=p_user_id;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.request_id desc),'[]'::jsonb) into items from (
   select request_id,product,diamonds_spent,units,premium_expires_at,wallet_balance_after,created_at from public.author_auto_post_purchases where author_id=a and user_id=p_user_id order by created_at desc,request_id desc limit 10 offset off
  ) x;
 else
  select count(*) into total from public.author_auto_post_credit_ledger where author_id=a and operation<>'purchase';
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc),'[]'::jsonb) into items from (
   select id,operation,credit_delta,credit_source,group_id,created_at from public.author_auto_post_credit_ledger where author_id=a and operation<>'purchase' order by created_at desc,id desc limit 10 offset off
  ) x;
 end if;
 return jsonb_build_object('state','ok','page',p_page,'page_size',10,'total',total,'items',items);
end;
$$;
revoke all on function public.author_auto_post_credit_history_v1(uuid,integer,text) from public,anon,authenticated;
grant execute on function public.author_auto_post_credit_history_v1(uuid,integer,text) to service_role;
commit;
