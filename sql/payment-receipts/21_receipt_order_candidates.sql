-- Read-only candidate list for a submitted receipt. Install after SQL 14.
-- Binding remains evidence association only; no payment or stock writes.
begin;
create or replace function public.shadow_receipt_order_candidates_v1(
  p_submission_id uuid, p_reader_id uuid, p_page integer default 1
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  r public.shadow_receipt_submissions_v1%rowtype;
  cid uuid;
  aid uuid;
  bound_id uuid;
  result jsonb;
  more boolean;
begin
  if p_submission_id is null or p_reader_id is null then raise exception 'RECEIPT_INVALID_ID'; end if;
  if p_page is null or p_page<1 or p_page>1000 then raise exception 'RECEIPT_INVALID_PAGE'; end if;
  select * into r from public.shadow_receipt_submissions_v1
    where submission_id=p_submission_id and reader_id=p_reader_id::text;
  if not found or r.state='upload_pending' or r.submitted_at is null then raise exception 'RECEIPT_NOT_FOUND'; end if;
  if r.conversation_id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or r.author_id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then raise exception 'RECEIPT_ACCESS_DENIED'; end if;
  cid:=r.conversation_id::uuid; aid:=r.author_id::uuid;
  -- Mirror the write RPC's private chat scope; write RPC rechecks at bind time.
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
  select b.order_id into bound_id from public.shadow_receipt_order_bindings_v1 b where b.submission_id=p_submission_id;
  -- Existing binding is immutable: never advertise another candidate.
  if bound_id is not null then
    return jsonb_build_object('submissionId',p_submission_id,'boundOrderId',bound_id,'items','[]'::jsonb,'hasMore',false,'page',p_page,'paymentApproved',false);
  end if;
  with candidates as (
    select o.id,o.total_usd,o.payment_status,o.created_at
    from public.author_preorder_orders o
    join public.author_preorder_campaigns c on c.id=o.campaign_id and c.author_page_id=aid
    where o.buyer_user_id=p_reader_id and o.author_page_id=aid and o.campaign_id::text=r.campaign_id
      and o.total_usd>0 and o.total_usd*100=trunc(o.total_usd*100)
      and o.total_usd*100<=9007199254740991 and o.payment_status is not null and o.created_at is not null
    order by o.created_at desc,o.id desc limit 11 offset ((p_page-1)*10)
  ), first_ten as (
    select * from candidates order by created_at desc,id desc limit 10
  )
  select coalesce((select jsonb_agg(jsonb_build_object('orderId',id,'amountMinor',total_usd*100,'paymentStatus',payment_status,'createdAt',created_at) order by created_at desc,id desc) from first_ten),'[]'::jsonb),
    (select count(*)>10 from candidates) into result,more;
  return jsonb_build_object('submissionId',p_submission_id,'boundOrderId',null,'items',result,'hasMore',more,'page',p_page,'paymentApproved',false);
end;
$$;
revoke all on function public.shadow_receipt_order_candidates_v1(uuid,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.shadow_receipt_order_candidates_v1(uuid,uuid,integer) to service_role;
commit;
