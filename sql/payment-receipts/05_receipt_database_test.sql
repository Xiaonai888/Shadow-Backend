-- Batch 02 / 5. Run AFTER 01-04 in Supabase SQL Editor as postgres.
-- Uses synthetic metadata only. No R2 requests or balance/order mutations. Always rolls back.
begin;
create temp table shadow_receipt_test_results(test text, passed boolean) on commit drop;
do $$
declare
  v_id uuid := gen_random_uuid(); v_key text; v_sealed text; v_result jsonb; v_rejected boolean;
  v_hint jsonb := '{"fields":{"transactionId":"00012345","senderName":"TEST READER","amountMinor":1200,"currency":"USD"},"warnings":[],"trusted":true,"status":"approved"}'::jsonb;
begin
  insert into shadow_receipt_test_results values
    ('reader cannot select private table',not has_table_privilege('authenticated','public.shadow_receipt_submissions_v1','SELECT')),
    ('reader cannot reserve',not has_function_privilege('authenticated','public.shadow_receipt_reserve_v1(uuid,text,text,text,text,text,integer)','EXECUTE')),
    ('anon cannot submit',not has_function_privilege('anon','public.shadow_receipt_submit_v1(uuid,text,text,text,text,integer,text,jsonb)','EXECUTE')),
    ('service role may reserve',has_function_privilege('service_role','public.shadow_receipt_reserve_v1(uuid,text,text,text,text,text,integer)','EXECUTE')),
    ('service role cannot directly update receipt',not has_table_privilege('service_role','public.shadow_receipt_submissions_v1','UPDATE'));
  v_result := public.shadow_receipt_reserve_v1(v_id,'test-reader','test-author','test-chat','test-campaign','image/jpeg',1024);
  v_key := v_result->>'objectKey'; v_sealed := 'payment-receipts/sealed/'||v_id::text;
  insert into shadow_receipt_test_results values ('reserve generates bound key',v_key='payment-receipts/staging/'||v_id::text);
  v_result := public.shadow_receipt_reserve_v1(v_id,'test-reader','test-author','test-chat','test-campaign','image/jpeg',1024);
  insert into shadow_receipt_test_results values ('reserve replay same key',v_result->>'objectKey'=v_key);
  v_rejected := false;
  begin perform public.shadow_receipt_reserve_v1(v_id,'other-reader','test-author','test-chat','test-campaign','image/jpeg',1024); exception when others then if sqlerrm <> 'RECEIPT_CONTEXT_CONFLICT' then raise; end if; v_rejected:=true; end;
  insert into shadow_receipt_test_results values ('reserve rejects different reader',v_rejected);
  v_rejected := false;
  begin perform public.shadow_receipt_submit_v1(v_id,'other-reader',v_key,v_sealed,'image/jpeg',1024,'test-etag',v_hint); exception when others then if sqlerrm <> 'RECEIPT_NOT_FOUND' then raise; end if; v_rejected:=true; end;
  insert into shadow_receipt_test_results values ('submit rejects different reader',v_rejected);
  v_rejected := false;
  begin perform public.shadow_receipt_submit_v1(v_id,'test-reader',v_key,v_sealed,'image/jpeg',2048,'test-etag',v_hint); exception when others then if sqlerrm <> 'RECEIPT_OBJECT_MISMATCH' then raise; end if; v_rejected:=true; end;
  insert into shadow_receipt_test_results values ('submit rejects size mismatch',v_rejected);
  v_result := public.shadow_receipt_submit_v1(v_id,'test-reader',v_key,v_sealed,'image/jpeg',1024,'test-etag',v_hint);
  insert into shadow_receipt_test_results values ('no order required, no auto approval',v_result->>'status'='awaiting_order');
  insert into shadow_receipt_test_results select 'OCR cannot declare trust or approval',ocr_hint->>'trusted'='false' and ocr_hint->>'status'='needs_review' from public.shadow_receipt_submissions_v1 where submission_id=v_id;
  insert into shadow_receipt_test_results select 'transaction ID leading zeros retained',ocr_hint#>>'{fields,transactionId}'='00012345' from public.shadow_receipt_submissions_v1 where submission_id=v_id;
  perform public.shadow_receipt_submit_v1(v_id,'test-reader',v_key,v_sealed,'image/jpeg',1024,'changed-etag','{}');
  insert into shadow_receipt_test_results select 'submit replay cannot overwrite',object_etag='test-etag' and ocr_hint#>>'{fields,transactionId}'='00012345' from public.shadow_receipt_submissions_v1 where submission_id=v_id;
  insert into shadow_receipt_test_results select 'one reserve and one submit audit event',count(*)=2 from public.shadow_receipt_events_v1 where submission_id=v_id;
end $$;
select test, case when passed is true then 'PASS' else 'FAIL' end as status from shadow_receipt_test_results;
rollback;
