-- Read-only catalog preflight for Receipt batches 01-22.
-- Run the entire query in Supabase SQL Editor. Export the single result as CSV.
-- No user data, secrets, payment records, function bodies or financial writes.
-- PASS confirms catalog structure/permissions, NOT runtime behavior.
-- INFO rows identify candidate payment writers for manual inspection only.
with expected_tables(name, service_read) as (values
 ('shadow_receipt_submissions_v1',true),
 ('shadow_receipt_events_v1',true),
 ('shadow_receipt_transaction_claims_v1',false),
 ('shadow_receipt_review_audit_v1',true),
 ('shadow_receipt_chat_notices_v1',false),
 ('shadow_receipt_order_bindings_v1',false)
), tables_checked as (
 select e.*,to_regclass('public.'||name) oid from expected_tables e
), expected_functions(signature,service_execute,security_definer) as (values
 ('shadow_receipt_clean_ocr_v1(jsonb)',false,false),
 ('shadow_receipt_reserve_v1(uuid,text,text,text,text,text,integer)',true,true),
 ('shadow_receipt_submit_v1(uuid,text,text,text,text,integer,text,jsonb)',true,true),
 ('shadow_receipt_normalize_name_v1(text)',false,false),
 ('shadow_receipt_name_match_v1(text,text)',false,false),
 ('shadow_receipt_transaction_conflict_v1(text)',false,false),
 ('shadow_receipt_compare_aba_v1(jsonb,jsonb,text,boolean)',false,false),
 ('shadow_receipt_match_aba_v1(uuid,text)',true,true),
 ('shadow_receipt_record_review_v1(uuid,text,text,text)',true,true),
 ('shadow_receipt_enqueue_chat_notice_v1()',false,true),
 ('shadow_receipt_claim_chat_notice_v1(uuid,text)',true,true),
 ('shadow_receipt_complete_chat_notice_v1(uuid,text)',true,true),
 ('shadow_receipt_bind_order_v1(uuid,uuid,uuid)',true,true),
 ('shadow_receipt_approval_checks_v1(jsonb,numeric,text,timestamptz,text,timestamptz,timestamptz,boolean,boolean)',false,false),
 ('shadow_receipt_approval_readiness_v1(uuid,text)',true,true),
 ('shadow_receipt_claim_internal_v1(text,text,text,uuid)',false,false),
 ('shadow_receipt_order_candidates_v1(uuid,uuid,integer)',true,true),
 ('shadow_receipt_notice_author_scope_v1(uuid,uuid)',false,true),
 ('shadow_receipt_notice_unread_count_v1(uuid,uuid)',true,true),
 ('shadow_receipt_notice_seen_v1(uuid,uuid,uuid)',true,true)
), functions_checked as (
 select e.*,to_regprocedure('public.'||signature) oid from expected_functions e
), required_columns(table_name,column_names) as (values
 ('telegram_payments',array['id','trx_id','payer_name','amount_usd','currency','outlet_name','transaction_time','status','match_status','matched_user_id','matched_payment_id']),
 ('payment_transactions',array['aba_trx_id']),
 ('shadow_mall_orders',array['aba_transaction_id']),
 ('author_store_orders',array['aba_transaction_id']),
 ('author_preorder_orders',array['id','campaign_id','author_page_id','buyer_user_id','created_at','total_usd','payment_status','paid_at','payment_reference']),
 ('author_preorder_campaigns',array['id','author_page_id','owner_user_id','status','open_at','close_at','published_at']),
 ('chat_conversations',array['id','author_page_id','conversation_type','is_group','request_status']),
 ('chat_participants',array['conversation_id','user_id','participant_role','deleted_at','muted_at']),
 ('chat_blocks',array['blocker_user_id','blocked_user_id']),
 ('author_pages',array['id','user_id','status'])
), column_checks as (
 select r.table_name, array(select c from unnest(r.column_names) as x(c)
 where not exists(select 1 from information_schema.columns i where i.table_schema='public' and i.table_name=r.table_name and i.column_name=x.c)) missing
 from required_columns r
), expected_keys(table_name,key_definition) as (values
 ('shadow_receipt_submissions_v1','PRIMARY KEY (submission_id)'),
 ('shadow_receipt_submissions_v1','UNIQUE (staging_key)'),
 ('shadow_receipt_submissions_v1','UNIQUE (sealed_key)'),
 ('shadow_receipt_events_v1','UNIQUE (submission_id, event_type)'),
 ('shadow_receipt_transaction_claims_v1','PRIMARY KEY (trx_id)'),
 ('shadow_receipt_transaction_claims_v1','UNIQUE (submission_id)'),
 ('shadow_receipt_transaction_claims_v1','UNIQUE (order_scope, order_id)'),
 ('shadow_receipt_order_bindings_v1','PRIMARY KEY (submission_id)'),
 ('shadow_receipt_chat_notices_v1','PRIMARY KEY (submission_id)')
), checks as (
 select 'table: '||t.name test,
 case when t.oid is null then 'MISSING'
 when not coalesce((select relrowsecurity from pg_class where oid=t.oid),false) then 'FAIL'
 when has_table_privilege('anon',t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 or has_table_privilege('authenticated',t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 or has_table_privilege('service_role',t.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then 'FAIL'
 when has_table_privilege('service_role',t.oid,'SELECT') is distinct from t.service_read then 'FAIL'
 else 'PASS' end result,'RLS and intended table privileges' detail from tables_checked t
 union all
 select 'rpc: '||f.signature,
 case when f.oid is null then 'MISSING'
 when has_function_privilege('anon',f.oid,'EXECUTE') or has_function_privilege('authenticated',f.oid,'EXECUTE') then 'FAIL'
 when has_function_privilege('service_role',f.oid,'EXECUTE') is distinct from f.service_execute then 'FAIL'
 when not coalesce((select p.prosecdef=f.security_definer and exists (select 1 from unnest(p.proconfig) as x(config) where x.config in ('search_path=','search_path=""')) from pg_proc p where p.oid=f.oid),false) then 'FAIL'
 else 'PASS' end,'RPC access, security mode and empty search_path' from functions_checked f
 union all
 select 'columns: '||table_name,case when cardinality(missing)=0 then 'PASS' else 'MISSING' end,
 case when cardinality(missing)=0 then 'Required columns present' else array_to_string(missing,', ') end from column_checks
 union all
 select 'key: '||k.table_name||' / '||k.key_definition,
 case when to_regclass('public.'||k.table_name) is null then 'MISSING'
 when exists(select 1 from pg_constraint c where c.conrelid=to_regclass('public.'||k.table_name) and c.contype in ('p','u') and pg_get_constraintdef(c.oid)=k.key_definition) then 'PASS' else 'FAIL' end,
 'Expected primary/unique key' from expected_keys k
 union all
 select 'notice enqueue trigger',case when exists(select 1 from pg_trigger t where t.tgrelid=to_regclass('public.shadow_receipt_events_v1') and t.tgname='shadow_receipt_enqueue_chat_notice_v1' and t.tgfoid=to_regprocedure('public.shadow_receipt_enqueue_chat_notice_v1()') and t.tgenabled in ('O','A') and not t.tgisinternal and t.tgtype=5) then 'PASS' else 'FAIL' end,'Enabled AFTER INSERT FOR EACH ROW'
 union all
 select 'internal claim volatility',case when exists(select 1 from pg_proc where oid=to_regprocedure('public.shadow_receipt_claim_internal_v1(text,text,text,uuid)') and provolatile='v') then 'PASS' else 'FAIL' end,'Claim must be volatile'
), inventory as (
 select 'writer candidate: '||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' test,
 'INFO' result, concat('references preorder=',p.prosrc ilike '%author_preorder_orders%', '; references bank=',p.prosrc ilike '%telegram_payments%', '; references shared claim=',p.prosrc ilike '%shadow_receipt_claim_internal_v1%', '; service_role execute=',has_function_privilege('service_role',p.oid,'EXECUTE')) detail
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.prokind='f' and p.proname not like 'shadow_receipt_%' and (
 p.proname in ('release_payment_from_telegram','release_premium_payment_from_telegram') or p.proname ilike '%preorder%' or p.proname ilike '%pre_order%' or p.prosrc ilike '%author_preorder_orders%'
 or (p.prosrc ilike '%telegram_payments%' and (p.prosrc ilike '%payment_transactions%' or p.prosrc ilike '%shadow_mall_orders%' or p.prosrc ilike '%author_store_orders%')))
), report as (
 select '00 CATALOG SUMMARY' test,case when count(*) filter(where result<>'PASS')=0 then 'PASS' else 'FAIL' end result,
 concat(count(*) filter(where result='PASS'),'/',count(*),' PASS; ',count(*) filter(where result='MISSING'),' MISSING; ',count(*) filter(where result='FAIL'),' FAIL') detail from checks
 union all select * from checks
 union all select * from inventory
 union all select 'PAYMENT FINALIZATION','NOT_VERIFIED','Catalog checks cannot authorize auto approval. Inspect all existing writers and trusted order-payment linkage; require atomic integration and runtime tests.'
)
select test,result,detail from report order by case when test='00 CATALOG SUMMARY' then 0 when result in ('FAIL','MISSING') then 1 when result='PASS' then 2 when result='INFO' then 3 else 4 end,test;
