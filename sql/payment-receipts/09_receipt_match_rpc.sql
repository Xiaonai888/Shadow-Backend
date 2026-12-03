-- Batch 03 / 4: service-role-only lookup of an existing sealed receipt and actual
-- Telegram ABA data. Return to authorized review staff only; never to reader chat.
-- Read only: no bank status, receipt state, order, claim or balance is changed.
begin;
create or replace function public.shadow_receipt_match_aba_v1(p_submission_id uuid,p_expected_outlet text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r public.shadow_receipt_submissions_v1%rowtype; v_trx text; v_bank jsonb; v_count integer; v_result jsonb;
begin
 select * into r from public.shadow_receipt_submissions_v1 where submission_id=p_submission_id;
 if not found then raise exception 'RECEIPT_NOT_FOUND'; end if;
 if r.state='upload_pending' or r.ocr_hint is null then return jsonb_build_object('status','receipt_not_submitted','canAutoApprove',false); end if;
 v_trx:=r.ocr_hint#>>'{fields,transactionId}';
 if v_trx is null or v_trx !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{4,127}$' then return jsonb_build_object('status','missing_transaction_id','canAutoApprove',false); end if;
 -- Do not search loosely by name or amount; avoids leaking unrelated bank rows.
 -- Two rows are enough to detect ambiguity; keep exact ID, including leading zeroes.
 select count(*), (jsonb_agg(q.bank)->0) into v_count,v_bank from (
  select jsonb_build_object('transactionId',t.trx_id,'payerName',t.payer_name,'amountMinor',case when t.currency='USD' and t.amount_usd>0 and t.amount_usd*100=trunc(t.amount_usd*100) then t.amount_usd*100 else null end,'currency',t.currency,'outletName',t.outlet_name,'paymentTime',t.transaction_time,'status',t.status,'matchStatus',t.match_status,'matchedUserId',t.matched_user_id,'matchedPaymentId',t.matched_payment_id) bank
  from public.telegram_payments t where t.trx_id=v_trx limit 2
 ) q;
 if v_count=0 then return jsonb_build_object('status','awaiting_bank_payment','canAutoApprove',false); end if;
 if v_count<>1 then return jsonb_build_object('status','ambiguous_transaction','canAutoApprove',false); end if;
 v_result:=public.shadow_receipt_compare_aba_v1(r.ocr_hint->'fields',v_bank,p_expected_outlet,public.shadow_receipt_transaction_conflict_v1(v_trx));
 return v_result||jsonb_build_object('submissionId',r.submission_id,'bank',v_bank-'matchedUserId'-'matchedPaymentId','requiresOrderBinding',true,'requiresTrustedEvidence',true);
end;
$$;
revoke all on function public.shadow_receipt_match_aba_v1(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.shadow_receipt_match_aba_v1(uuid,text) to service_role;
commit;
