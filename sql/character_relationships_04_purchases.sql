-- Batch 01 / 4. Atomic single-slot purchase using the existing Reader Wallet.
-- Installing this function DOES NOT debit any wallet. Backend activation comes later.
begin;
create or replace function public.cr_purchase_slot_v1(p_user_id text,p_request_id uuid,p_kind text,p_structure_id uuid,p_expected_price integer)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  v_author text; v_s public.character_relationship_structures%rowtype;
  v_receipt public.character_relationship_purchases%rowtype;
  v_slots integer; v_used integer; v_price integer; v_before bigint; v_after bigint;
begin
  if p_user_id is null or btrim(p_user_id)='' or p_request_id is null or p_kind is null or p_kind not in ('structure','member') or (p_kind='structure' and p_structure_id is not null) or (p_kind='member' and p_structure_id is null) then raise exception 'CR_INVALID_PURCHASE'; end if;
  v_price:=case when p_kind='structure' then 10 else 1 end;
  if p_expected_price is distinct from v_price then raise exception 'CR_PRICE_CHANGED'; end if;
  -- Serialize retry IDs even if an account's active author page changes.
  perform pg_advisory_xact_lock(hashtextextended('cr-purchase-reader:'||p_user_id,0));
  v_author:=public.cr_owner_v1(p_user_id,true);
  select * into v_receipt from public.character_relationship_purchases where reader_user_id=p_user_id and request_id=p_request_id;
  if found then
    if v_receipt.author_id<>v_author or v_receipt.kind<>p_kind or v_receipt.structure_id is distinct from p_structure_id or v_receipt.price<>v_price then raise exception 'CR_REQUEST_CONFLICT'; end if;
    return jsonb_build_object('ok',true,'purchase_id',v_receipt.id,'kind',v_receipt.kind,'structure_id',v_receipt.structure_id,'price',v_receipt.price,'balance_after',v_receipt.balance_after,'purchased_slots_after',v_receipt.purchased_slots_after,'replayed',true);
  end if;
  if p_kind='structure' then
    select purchased_slots into strict v_slots from public.character_relationship_quotas where author_id=v_author;
    select count(*)::integer into v_used from public.character_relationship_structures where author_id=v_author and deleted_at is null;
  else
    select * into v_s from public.character_relationship_structures where id=p_structure_id and author_id=v_author and deleted_at is null;
    if not found then raise exception 'CR_NOT_FOUND'; end if;
    v_slots:=v_s.purchased_member_slots;
    select count(*)::integer into v_used from public.character_relationship_members where structure_id=v_s.id;
  end if;
  if v_slots>=9900 then raise exception 'CR_SLOT_LIMIT'; end if;
  if v_used<100+v_slots then raise exception 'CR_FREE_SLOT_AVAILABLE'; end if;
  -- Same wallet row as the existing Character Registration purchase RPC.
  select w.diamond_balance into strict v_before from public.user_wallets w join public.author_pages a on a.user_id=w.user_id where a.id::text=v_author and a.user_id::text=p_user_id and a.status='active' for update of w;
  if v_before is null or v_before<v_price then raise exception 'INSUFFICIENT_DIAMONDS'; end if;
  update public.user_wallets w set diamond_balance=w.diamond_balance-v_price,updated_at=now()
    where w.user_id::text=p_user_id and w.diamond_balance>=v_price returning w.diamond_balance into strict v_after;
  if p_kind='structure' then
    update public.character_relationship_quotas set purchased_slots=purchased_slots+1 where author_id=v_author returning purchased_slots into strict v_slots;
  else
    update public.character_relationship_structures set purchased_member_slots=purchased_member_slots+1,updated_at=now(),revision=revision+1 where id=p_structure_id returning purchased_member_slots into strict v_slots;
  end if;
  insert into public.character_relationship_purchases(author_id,reader_user_id,request_id,kind,structure_id,price,balance_before,balance_after,purchased_slots_after)
    values(v_author,p_user_id,p_request_id,p_kind,p_structure_id,v_price,v_before,v_after,v_slots) returning * into strict v_receipt;
  return jsonb_build_object('ok',true,'purchase_id',v_receipt.id,'kind',p_kind,'structure_id',p_structure_id,'price',v_price,'balance_after',v_after,'purchased_slots_after',v_slots,'replayed',false);
exception when no_data_found then raise exception 'CR_WALLET_UNAVAILABLE';
  when too_many_rows then raise exception 'CR_ACCOUNT_CONFLICT';
end $$;
revoke all on function public.cr_purchase_slot_v1(text,uuid,text,uuid,integer) from public,anon,authenticated;
grant execute on function public.cr_purchase_slot_v1(text,uuid,text,uuid,integer) to service_role;
commit;
