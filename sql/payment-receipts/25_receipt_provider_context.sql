-- Read-only context for an explicit admin PayWay check. No receipt-based release.
-- Install after migrations 14 and 16. Does not modify existing payment functions.
begin;
create or replace function public.shadow_receipt_provider_context_v1(p_submission_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 r public.shadow_receipt_submissions_v1%rowtype;
 b public.shadow_receipt_order_bindings_v1%rowtype;
 o public.author_preorder_orders%rowtype;
 i public.author_preorder_payment_intents%rowtype;
 base jsonb;
begin
 if p_submission_id is null then raise exception 'RECEIPT_INVALID_ID'; end if;
 select * into r from public.shadow_receipt_submissions_v1 where submission_id=p_submission_id;
 if not found or r.state='upload_pending' or r.submitted_at is null then
   raise exception 'RECEIPT_NOT_FOUND';
 end if;
 base:=jsonb_build_object('submissionId',p_submission_id);
 select * into b from public.shadow_receipt_order_bindings_v1 where submission_id=p_submission_id;
 if not found then return base||jsonb_build_object('status','unbound'); end if;
 select * into o from public.author_preorder_orders where id=b.order_id;
 if not found or o.buyer_user_id::text is distinct from r.reader_id
    or o.author_page_id::text is distinct from r.author_id
    or o.campaign_id::text is distinct from r.campaign_id
    or not exists(select 1 from public.author_preorder_campaigns c where c.id=o.campaign_id and c.author_page_id=o.author_page_id) then
   return base||jsonb_build_object('status','scope_mismatch');
 end if;
 base:=base||jsonb_build_object('orderId',o.id);
 if not coalesce((o.payment_status='pending' and o.fulfillment_status='awaiting_payment' and o.paid_at is null)
      or (o.payment_status='paid' and o.paid_at is not null),false) then
   return base||jsonb_build_object('status','order_not_payable');
 end if;
 select * into i from public.author_preorder_payment_intents where order_id=o.id;
 if not found then return base||jsonb_build_object('status','missing_intent'); end if;
 if i.currency is distinct from 'USD' or i.expected_amount_usd is distinct from o.total_usd
    or o.total_usd is null or o.total_usd<=0
    or i.merchant_transaction_id is null or i.merchant_transaction_id !~ '^P[A-Z0-9]{12,39}$'
    or i.created_at is null or i.expires_at is null or i.created_at<o.created_at or i.expires_at<=i.created_at
    or (o.payment_reference is not null and o.payment_reference is distinct from i.merchant_transaction_id)
    or (o.payment_status='paid' and o.payment_reference is distinct from i.merchant_transaction_id)
    or (o.payment_status='pending' and i.finalized_at is not null) then
   return base||jsonb_build_object('status','intent_mismatch');
 end if;
 -- Private server-to-server data. The HTTP service must NOT return intent ID,
 -- raw provider details, receipt OCR, or customer details to its caller.
 return base||jsonb_build_object('status','ready','orderPaymentStatus',o.payment_status,
   'intent',jsonb_build_object('order_id',o.id,'merchant_transaction_id',i.merchant_transaction_id,
   'expected_amount_usd',i.expected_amount_usd::text,'currency',i.currency,
   'created_at',i.created_at,'expires_at',i.expires_at));
end; $$;
revoke all on function public.shadow_receipt_provider_context_v1(uuid) from public,anon,authenticated,service_role;
grant execute on function public.shadow_receipt_provider_context_v1(uuid) to service_role;
commit;
