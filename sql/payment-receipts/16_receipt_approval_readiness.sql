-- Read-only gate, NOT a payment release. Requires receipt migrations 01-09 and 14.
-- No legacy payment writer or stock/fee logic is changed. No new credentials.
begin;
create or replace function public.shadow_receipt_approval_checks_v1(
 p_match jsonb, p_order_amount numeric, p_order_status text, p_paid_at timestamptz,
 p_order_reference text, p_order_created timestamptz, p_bank_time timestamptz,
 p_preorder_conflict boolean, p_scope_valid boolean
) returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare
 v_exact boolean := coalesce(p_match->>'status'='exact_candidate',false);
 v_amount boolean := coalesce(p_order_amount>0 and p_order_amount=trunc(p_order_amount)
   and jsonb_typeof(p_match#>'{bank,amountMinor}')='number'
   and p_match#>'{bank,amountMinor}'=to_jsonb(p_order_amount)
   and p_match#>>'{bank,currency}'='USD',false);
 v_time boolean := coalesce(p_bank_time>=p_order_created,false);
 -- An unpaid-looking order is NOT proof that it is eligible for payment.
 v_unpaid boolean := coalesce(length(btrim(p_order_status))>0 and lower(btrim(p_order_status))<>'paid'
    and p_paid_at is null and nullif(btrim(p_order_reference),'') is null,false);
 v_status text;
begin
 v_status:=case
  when p_scope_valid is distinct from true then 'scope_review'
  when p_preorder_conflict is distinct from false then 'transaction_conflict'
  when not v_exact then 'bank_match_review'
  when not v_amount then 'order_amount_review'
  when not v_unpaid then 'order_state_review'
  when not v_time then 'payment_time_review'
  else 'candidate_manual_review' end;
 return jsonb_build_object('status',v_status,'checks',jsonb_build_object(
   'scope',p_scope_valid is true,'exactBankMatch',v_exact,'orderAmount',v_amount,
   'unpaidLooking',v_unpaid,'paymentAfterOrder',v_time,'noPreorderConflict',p_preorder_conflict is false,
   'trustedOrderPaymentLink',false,'sharedAtomicClaim',false,'verifiedFinalizer',false),
   'canAutoApprove',false,'paymentApproved',false);
end;
$$;
revoke all on function public.shadow_receipt_approval_checks_v1(jsonb,numeric,text,timestamptz,text,timestamptz,timestamptz,boolean,boolean) from public,anon,authenticated,service_role;

create or replace function public.shadow_receipt_approval_readiness_v1(p_submission_id uuid,p_expected_outlet text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 r public.shadow_receipt_submissions_v1%rowtype;
 o public.author_preorder_orders%rowtype;
 b public.shadow_receipt_order_bindings_v1%rowtype;
 m jsonb; v_trx text; v_time timestamptz; v_scope boolean; v_conflict boolean;
begin
 select * into r from public.shadow_receipt_submissions_v1 where submission_id=p_submission_id;
 if not found then raise exception 'RECEIPT_NOT_FOUND'; end if;
 if r.state='upload_pending' or r.submitted_at is null then
  return jsonb_build_object('submissionId',p_submission_id,'status','receipt_not_submitted','checks','{}'::jsonb,'canAutoApprove',false,'paymentApproved',false);
 end if;
 select * into b from public.shadow_receipt_order_bindings_v1 where submission_id=p_submission_id;
 if not found then
  return jsonb_build_object('submissionId',p_submission_id,'status','awaiting_order_binding','checks','{}'::jsonb,'canAutoApprove',false,'paymentApproved',false);
 end if;
 select * into o from public.author_preorder_orders where id=b.order_id;
 if not found then raise exception 'RECEIPT_ORDER_NOT_FOUND'; end if;
 v_scope:=coalesce(o.buyer_user_id::text=r.reader_id and o.author_page_id::text=r.author_id and o.campaign_id::text=r.campaign_id,false)
  and exists(select 1 from public.author_preorder_campaigns c where c.id=o.campaign_id and c.author_page_id=o.author_page_id);
 v_trx:=r.ocr_hint#>>'{fields,transactionId}';
 m:=public.shadow_receipt_match_aba_v1(p_submission_id,p_expected_outlet);
 -- The timestamp comes only from the trusted ABA row. Missing/invalid is blocked.
 if v_trx is not null and m->>'status'='exact_candidate' then
  select t.transaction_time into v_time from public.telegram_payments t where t.trx_id=v_trx;
 end if;
 -- Existing Pre-order references are an extra conflict check, not an atomic claim.
 v_conflict:=v_trx is null or exists(select 1 from public.author_preorder_orders x where x.payment_reference=v_trx);
 return public.shadow_receipt_approval_checks_v1(m,o.total_usd*100,o.payment_status::text,o.paid_at,o.payment_reference::text,o.created_at,v_time,v_conflict,v_scope)
   ||jsonb_build_object('submissionId',p_submission_id,'orderId',o.id);
end;
$$;
revoke all on function public.shadow_receipt_approval_readiness_v1(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.shadow_receipt_approval_readiness_v1(uuid,text) to service_role;
commit;
