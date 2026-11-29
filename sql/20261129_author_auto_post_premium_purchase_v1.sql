begin;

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
revoke all on function public.author_auto_post_purchase_v1(uuid,uuid,text,integer,integer) from public,anon,authenticated;
grant execute on function public.author_auto_post_purchase_v1(uuid,uuid,text,integer,integer) to service_role;
commit;
