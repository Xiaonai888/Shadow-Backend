-- Batch 03 / 3: pure comparison. All outcomes are advisory; never releases money.
begin;
create or replace function public.shadow_receipt_compare_aba_v1(
 p_fields jsonb,p_bank jsonb,p_expected_outlet text,p_conflict boolean
) returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare v_name text; v_id boolean; v_amount boolean; v_currency boolean; v_outlet boolean; v_available boolean; v_status text;
begin
 if p_fields is null or jsonb_typeof(p_fields)<>'object' or p_bank is null or jsonb_typeof(p_bank)<>'object' then
  return jsonb_build_object('status','needs_review','reason','missing_data','canAutoApprove',false);
 end if;
 v_name:=public.shadow_receipt_name_match_v1(p_fields->>'senderName',p_bank->>'payerName');
 v_id:=coalesce(p_fields->>'transactionId'=p_bank->>'transactionId' and length(p_fields->>'transactionId')>=5,false);
 v_currency:=coalesce(p_fields->>'currency'=p_bank->>'currency' and p_bank->>'currency'='USD',false);
 v_amount:=coalesce(jsonb_typeof(p_fields->'amountMinor')='number' and jsonb_typeof(p_bank->'amountMinor')='number' and p_fields->'amountMinor'=p_bank->'amountMinor',false);
 -- Merchant identity comes from server configuration, never from the reader.
 v_outlet:=coalesce(length(btrim(p_expected_outlet))>0 and public.shadow_receipt_normalize_name_v1(p_expected_outlet)=public.shadow_receipt_normalize_name_v1(p_bank->>'outletName'),false);
 -- Only a finished, unmatched ABA alert is a candidate; 'received' may still be processing.
 v_available:=coalesce(p_bank->>'status'='unmatched' and p_bank->>'matchStatus'='unmatched' and p_bank->>'matchedUserId' is null and p_bank->>'matchedPaymentId' is null,false);
 v_status:=case when p_conflict is distinct from false then 'transaction_conflict'
  when not v_available then 'bank_payment_unavailable'
  when not v_outlet then 'merchant_review'
  when v_id and v_currency and v_amount and v_name='exact' then 'exact_candidate'
  when v_id and v_currency and v_amount and v_name='similar' then 'similar_name_review'
  else 'needs_review' end;
 return jsonb_build_object('status',v_status,'checks',jsonb_build_object('transactionId',v_id,'amount',v_amount,'currency',v_currency,'name',v_name,'merchant',v_outlet,'bankAvailable',v_available,'transactionConflict',p_conflict),'canAutoApprove',false);
end;
$$;
revoke all on function public.shadow_receipt_compare_aba_v1(jsonb,jsonb,text,boolean) from public,anon,authenticated,service_role;
commit;
