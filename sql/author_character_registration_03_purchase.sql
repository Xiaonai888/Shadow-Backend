-- Character Registration: atomic Reader Wallet diamond purchase.
-- Install after 01; no balances are changed by installing this migration.
begin;
create table if not exists public.author_character_slot_purchases (
  id uuid primary key default gen_random_uuid(),
  author_id text not null references public.author_character_quotas(author_id),
  reader_user_id text not null,
  request_id uuid not null,
  quantity integer not null check (quantity between 1 and 1000),
  unit_price_diamonds integer not null check (unit_price_diamonds = 10),
  total_diamonds integer not null check (total_diamonds = quantity * unit_price_diamonds),
  diamond_balance_before bigint not null check (diamond_balance_before >= total_diamonds),
  diamond_balance_after bigint not null check (diamond_balance_after = diamond_balance_before - total_diamonds),
  purchased_slots_after integer not null check (purchased_slots_after between quantity and 1000000),
  created_at timestamptz not null default now(),
  unique(reader_user_id, request_id)
);
create index if not exists author_character_slot_purchases_owner_idx on public.author_character_slot_purchases(author_id,created_at desc);
alter table public.author_character_slot_purchases enable row level security;
revoke all on public.author_character_slot_purchases from public,anon,authenticated,service_role;
grant select,insert on public.author_character_slot_purchases to service_role;

create or replace function public.author_character_purchase_slots_v1(
  p_user_id text, p_request_id uuid, p_quantity integer, p_expected_unit_price_diamonds integer
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  v_author public.author_pages%rowtype;
  v_quota public.author_character_quotas%rowtype;
  v_purchase public.author_character_slot_purchases%rowtype;
  v_before bigint; v_after bigint;
  v_total integer; v_price constant integer := 10;
begin
  if p_user_id is null or btrim(p_user_id)='' or p_request_id is null or p_quantity is null or p_quantity not between 1 and 1000 then
    raise exception 'CHARACTER_INVALID_PURCHASE';
  end if;
  if p_expected_unit_price_diamonds is distinct from v_price then raise exception 'CHARACTER_PRICE_CHANGED'; end if;
  v_total := p_quantity * v_price;
  -- Serialize retries by reader account, including a possible author-page switch.
  perform pg_advisory_xact_lock(hashtextextended('author-character-purchase:'||p_user_id,0));
  select * into strict v_author from public.author_pages where user_id::text=p_user_id and status='active';
  insert into public.author_character_quotas(author_id) values(v_author.id::text) on conflict do nothing;
  select * into strict v_quota from public.author_character_quotas where author_id=v_author.id::text for update;
  select * into v_purchase from public.author_character_slot_purchases where reader_user_id=p_user_id and request_id=p_request_id;
  if found then
    if v_purchase.author_id<>v_author.id::text or v_purchase.quantity<>p_quantity or v_purchase.unit_price_diamonds<>v_price then
      raise exception 'CHARACTER_REQUEST_CONFLICT';
    end if;
    -- Return the original receipt; never debit twice. A separate wallet refresh shows the live balance.
    return jsonb_build_object('ok',true,'purchase_id',v_purchase.id,'quantity',v_purchase.quantity,'unit_price_diamonds',v_price,'total_diamonds',v_purchase.total_diamonds,'diamond_balance_after',v_purchase.diamond_balance_after,'purchased_slots_after',v_purchase.purchased_slots_after,'replayed',true);
  end if;
  if v_quota.purchased_slots > 1000000-p_quantity then raise exception 'CHARACTER_SLOT_LIMIT'; end if;
  -- Use the same existing Reader Wallet used for episode unlocks. Never create a new wallet.
  select diamond_balance into v_before from public.user_wallets where user_id=v_author.user_id for update;
  if not found or v_before is null or v_before<v_total then raise exception 'INSUFFICIENT_DIAMONDS'; end if;
  update public.user_wallets set diamond_balance=diamond_balance-v_total,updated_at=now()
    where user_id=v_author.user_id and diamond_balance>=v_total returning diamond_balance into strict v_after;
  update public.author_character_quotas set purchased_slots=purchased_slots+p_quantity
    where author_id=v_author.id::text returning * into strict v_quota;
  insert into public.author_character_slot_purchases(author_id,reader_user_id,request_id,quantity,unit_price_diamonds,total_diamonds,diamond_balance_before,diamond_balance_after,purchased_slots_after)
    values(v_author.id::text,p_user_id,p_request_id,p_quantity,v_price,v_total,v_before,v_after,v_quota.purchased_slots)
    returning * into strict v_purchase;
  return jsonb_build_object('ok',true,'purchase_id',v_purchase.id,'quantity',p_quantity,'unit_price_diamonds',v_price,'total_diamonds',v_total,'diamond_balance_after',v_after,'purchased_slots_after',v_quota.purchased_slots,'replayed',false);
exception when no_data_found then raise exception 'CHARACTER_AUTHOR_REQUIRED';
  when too_many_rows then raise exception 'CHARACTER_ACCOUNT_CONFLICT';
end $$;
revoke all on function public.author_character_purchase_slots_v1(text,uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.author_character_purchase_slots_v1(text,uuid,integer,integer) to service_role;
commit;
