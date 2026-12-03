-- Batch 03 / 5: synthetic rules + schema/privilege checks. No real payment writes.
-- Run after Batch 02 and 06-09. All test fixtures are rolled back.
begin;
-- Fail early with a useful migration hint instead of an undefined-function error.
do $$
begin
 if to_regprocedure('public.shadow_receipt_normalize_name_v1(text)') is null
    or to_regprocedure('public.shadow_receipt_name_match_v1(text,text)') is null then
  raise exception 'SQL 06 missing: run 06_receipt_name_matching.sql successfully first';
 end if;
 if to_regclass('public.shadow_receipt_transaction_claims_v1') is null
    or to_regprocedure('public.shadow_receipt_transaction_conflict_v1(text)') is null then
  raise exception 'SQL 07 missing: run 07_receipt_transaction_guard.sql first';
 end if;
 if to_regprocedure('public.shadow_receipt_compare_aba_v1(jsonb,jsonb,text,boolean)') is null then
  raise exception 'SQL 08 missing: run 08_receipt_match_rules.sql first';
 end if;
 if to_regprocedure('public.shadow_receipt_match_aba_v1(uuid,text)') is null then
  raise exception 'SQL 09 missing: run 09_receipt_match_rpc.sql first';
 end if;
end;
$$;
create temp table shadow_receipt_match_tests(test text,passed boolean) on commit drop;
do $$
declare f jsonb:='{"transactionId":"00012345","senderName":"RA LEYLEY","amountMinor":1200,"currency":"USD"}';
 b jsonb:='{"transactionId":"00012345","payerName":"RA LEYLEY","amountMinor":1200,"currency":"USD","outletName":"SHADOW","status":"unmatched","matchStatus":"unmatched"}';
 id uuid:=gen_random_uuid(); duplicate_blocked boolean:=false;
begin
 insert into shadow_receipt_match_tests values
 ('case and spacing',public.shadow_receipt_name_match_v1('Ra ley ley','RALEYLEY')='exact'),
 ('one character fuzzy review',public.shadow_receipt_name_match_v1('RA LEYLY','RA LEYLEY')='similar'),
 ('short fuzzy rejected',public.shadow_receipt_name_match_v1('RA','RB')='different'),
 ('unrelated name',public.shadow_receipt_name_match_v1('SOK DARA','RA LEYLEY')='different'),
 ('missing name',public.shadow_receipt_name_match_v1(null,'RA LEYLEY')='missing'),
 ('exact candidate only',public.shadow_receipt_compare_aba_v1(f,b,'SHADOW',false)->>'status'='exact_candidate'),
 ('never auto approve',public.shadow_receipt_compare_aba_v1(f,b,'SHADOW',false)->>'canAutoApprove'='false'),
 ('fuzzy review',public.shadow_receipt_compare_aba_v1(f||'{"senderName":"RA LEYLY"}',b,'SHADOW',false)->>'status'='similar_name_review'),
 ('leading zeros not removed',public.shadow_receipt_compare_aba_v1(f||'{"transactionId":"12345"}',b,'SHADOW',false)->>'status'='needs_review'),
 ('wrong amount',public.shadow_receipt_compare_aba_v1(f||'{"amountMinor":1201}',b,'SHADOW',false)->>'status'='needs_review'),
 ('wrong currency',public.shadow_receipt_compare_aba_v1(f||'{"currency":"KHR"}',b,'SHADOW',false)->>'status'='needs_review'),
 ('wrong merchant',public.shadow_receipt_compare_aba_v1(f,b,'OTHER',false)->>'status'='merchant_review'),
 ('merchant missing',public.shadow_receipt_compare_aba_v1(f,b,null,false)->>'status'='merchant_review'),
 ('existing claim',public.shadow_receipt_compare_aba_v1(f,b,'SHADOW',true)->>'status'='transaction_conflict'),
 ('unknown claim status fails closed',public.shadow_receipt_compare_aba_v1(f,b,'SHADOW',null)->>'status'='transaction_conflict'),
 ('bot still processing',public.shadow_receipt_compare_aba_v1(f,b||'{"status":"received"}','SHADOW',false)->>'status'='bank_payment_unavailable'),
 ('bot already matched',public.shadow_receipt_compare_aba_v1(f,b||'{"matchedUserId":"existing"}','SHADOW',false)->>'status'='bank_payment_unavailable'),
 ('reader cannot match',not has_function_privilege('authenticated','public.shadow_receipt_match_aba_v1(uuid,text)','EXECUTE')),
 ('anon cannot match',not has_function_privilege('anon','public.shadow_receipt_match_aba_v1(uuid,text)','EXECUTE')),
 ('backend can match',has_function_privilege('service_role','public.shadow_receipt_match_aba_v1(uuid,text)','EXECUTE')),
 ('backend cannot directly claim',not has_table_privilege('service_role','public.shadow_receipt_transaction_claims_v1','INSERT'));
 insert into public.shadow_receipt_transaction_claims_v1(trx_id,order_scope,order_id) values('test-'||id,'test',id::text);
 begin insert into public.shadow_receipt_transaction_claims_v1(trx_id,order_scope,order_id) values('test-'||id,'other-test',id::text); exception when unique_violation then duplicate_blocked:=true; end;
 insert into shadow_receipt_match_tests values ('duplicate transaction claim blocked',duplicate_blocked);
 -- Check deployed schema without mutating financial data.
 insert into shadow_receipt_match_tests select 'ABA source columns present',count(*)=10 from information_schema.columns where table_schema='public' and table_name='telegram_payments' and column_name in ('trx_id','payer_name','amount_usd','currency','outlet_name','transaction_time','status','match_status','matched_user_id','matched_payment_id');
 insert into shadow_receipt_match_tests select 'legacy conflict columns present',count(*)=3 from information_schema.columns where table_schema='public' and ((table_name='payment_transactions' and column_name='aba_trx_id') or (table_name in ('shadow_mall_orders','author_store_orders') and column_name='aba_transaction_id'));
end $$;
select test,case when passed is true then 'PASS' else 'FAIL' end as status from shadow_receipt_match_tests;
rollback;
