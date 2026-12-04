-- Internal atomic ledger primitive only. Requires migrations 07 and 14.
-- NOT a payment finalizer. No API or application role may execute it.
-- A future trusted finalizer must verify the bank/order relationship and use
-- this primitive in the SAME database transaction as all payment side effects.
begin;
create or replace function public.shadow_receipt_claim_internal_v1(
  p_trx_id text, p_order_scope text, p_order_id text, p_submission_id uuid
) returns text
language plpgsql volatile security invoker set search_path='' as $$
declare
  v_inserted text;
  v_existing public.shadow_receipt_transaction_claims_v1%rowtype;
begin
  if p_trx_id is null or p_trx_id !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{4,127}$'
    or p_order_scope is null or p_order_scope not in (
      'payment_transactions','shadow_mall_orders','author_store_orders','author_preorder_orders')
    or p_order_id is null or length(p_order_id) not between 1 and 200
    or p_order_id <> btrim(p_order_id) then
    raise exception 'RECEIPT_CLAIM_INVALID_INPUT';
  end if;
  -- Diamond and Premium share payment_transactions: no separate namespaces.
  if p_order_scope = 'author_preorder_orders' then
    if p_submission_id is null or not exists (
      select 1 from public.shadow_receipt_order_bindings_v1 b
      join public.shadow_receipt_submissions_v1 r on r.submission_id=b.submission_id
      where b.submission_id=p_submission_id and b.order_id::text=p_order_id
        and r.state<>'upload_pending' and r.submitted_at is not null
        and r.ocr_hint#>>'{fields,transactionId}'=p_trx_id
    ) then raise exception 'RECEIPT_CLAIM_BINDING_REQUIRED'; end if;
  elsif p_submission_id is not null then
    raise exception 'RECEIPT_CLAIM_INVALID_INPUT';
  end if;
  -- All three existing unique constraints are enforced at INSERT, including
  -- concurrent claims. No read-then-insert race and no overwrite on conflict.
  insert into public.shadow_receipt_transaction_claims_v1
    (trx_id,order_scope,order_id,submission_id)
    values(p_trx_id,p_order_scope,p_order_id,p_submission_id)
    on conflict do nothing returning trx_id into v_inserted;
  if v_inserted is not null then return 'claimed'; end if;
  select * into v_existing from public.shadow_receipt_transaction_claims_v1
    where trx_id=p_trx_id;
  if found and v_existing.order_scope=p_order_scope
    and v_existing.order_id=p_order_id
    and v_existing.submission_id is not distinct from p_submission_id then
    return 'already_claimed';
  end if;
  raise exception 'RECEIPT_CLAIM_CONFLICT';
end;
$$;
revoke all on function public.shadow_receipt_claim_internal_v1(text,text,text,uuid)
  from public,anon,authenticated,service_role;
-- Preserve SQL 07: application roles have no direct ledger access.
commit;
