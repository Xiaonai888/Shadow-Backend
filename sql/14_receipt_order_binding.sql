-- Evidence association ONLY. Requires existing Pre-order schema and receipt SQL 01.
-- No order creation, payment release, stock reservation or transaction allocation.
-- Install before 15. Do not run if the deployed schema preflight is missing.
begin;
create table if not exists public.shadow_receipt_order_bindings_v1 (
  submission_id uuid primary key references public.shadow_receipt_submissions_v1(submission_id) on delete restrict,
  order_id uuid not null references public.author_preorder_orders(id) on delete restrict,
  bound_at timestamptz not null default clock_timestamp()
);
-- Multiple receipts may relate to the same order (e.g. a corrected screenshot).
-- This association does NOT claim a bank transaction or prove that money arrived.
create index if not exists shadow_receipt_order_binding_order_idx_v1
  on public.shadow_receipt_order_bindings_v1(order_id, bound_at desc);
alter table public.shadow_receipt_order_bindings_v1 enable row level security;
revoke all on public.shadow_receipt_order_bindings_v1 from public, anon, authenticated, service_role;

create or replace function public.shadow_receipt_bind_order_v1(
  p_submission_id uuid, p_reader_id uuid, p_order_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r public.shadow_receipt_submissions_v1%rowtype;
  o public.author_preorder_orders%rowtype;
  b public.shadow_receipt_order_bindings_v1%rowtype;
  cid uuid;
  aid uuid;
begin
  if p_submission_id is null or p_reader_id is null or p_order_id is null then
    raise exception 'RECEIPT_INVALID_ID';
  end if;
  -- Serialize competing binding requests for the same receipt.
  select * into r from public.shadow_receipt_submissions_v1
    where submission_id=p_submission_id and reader_id=p_reader_id::text for update;
  if not found or r.state='upload_pending' or r.submitted_at is null then
    raise exception 'RECEIPT_NOT_FOUND';
  end if;
  if r.conversation_id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
     or r.author_id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    raise exception 'RECEIPT_ACCESS_DENIED';
  end if;
  cid:=r.conversation_id::uuid; aid:=r.author_id::uuid;
  -- Recheck the current private chat relationship; never accept client author IDs.
  if not exists (
    select 1 from public.chat_conversations c
    join public.author_pages a on a.id=c.author_page_id
    join public.chat_participants rp on rp.conversation_id=c.id and rp.user_id=p_reader_id
    join public.chat_participants ap on ap.conversation_id=c.id and ap.user_id=a.user_id
    where c.id=cid and c.author_page_id=aid and c.conversation_type='reader_author'
      and c.is_group=false and c.request_status in ('accepted','pending')
      and a.status='active' and a.user_id<>p_reader_id
      and rp.participant_role='reader' and rp.deleted_at is null
      and ap.participant_role='author' and ap.deleted_at is null
      and (select count(*) from public.chat_participants x where x.conversation_id=c.id)=2
      and not exists(select 1 from public.chat_blocks x where
        (x.blocker_user_id=p_reader_id and x.blocked_user_id=a.user_id) or
        (x.blocker_user_id=a.user_id and x.blocked_user_id=p_reader_id))
  ) then raise exception 'RECEIPT_ACCESS_DENIED'; end if;

  -- Same buyer, same author page, same campaign. Amount/status come from DB.
  -- Association is not payment eligibility: even a cancelled or paid order can
  -- be associated for audit. A later payment workflow must separately validate
  -- the exact payable status, expiry, stock, trusted destination and bank claim.
  select * into o from public.author_preorder_orders
    where id=p_order_id and buyer_user_id=p_reader_id
      and author_page_id=aid and campaign_id::text=r.campaign_id for share;
  if not found then raise exception 'RECEIPT_ORDER_NOT_FOUND'; end if;
  if not exists(select 1 from public.author_preorder_campaigns c
      where c.id=o.campaign_id and c.author_page_id=aid) then
    raise exception 'RECEIPT_ORDER_NOT_FOUND';
  end if;
  if o.total_usd is null or o.total_usd<=0 or o.total_usd*100<>trunc(o.total_usd*100)
      or o.total_usd*100>9007199254740991 or o.payment_status is null then
    raise exception 'RECEIPT_ORDER_INVALID';
  end if;

  select * into b from public.shadow_receipt_order_bindings_v1 where submission_id=p_submission_id;
  if found then
    if b.order_id<>p_order_id then raise exception 'RECEIPT_ORDER_BINDING_CONFLICT'; end if;
  else
    insert into public.shadow_receipt_order_bindings_v1(submission_id,order_id)
      values(p_submission_id,p_order_id) returning * into b;
  end if;
  return jsonb_build_object('submissionId',p_submission_id,'orderId',b.order_id,
    'boundAt',b.bound_at,'status','bound_for_review','orderPaymentStatus',o.payment_status,
    'orderAmountMinor',o.total_usd*100,'currency','USD','paymentApproved',false);
end;
$$;
revoke all on function public.shadow_receipt_bind_order_v1(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.shadow_receipt_bind_order_v1(uuid,uuid,uuid) to service_role;
commit;
