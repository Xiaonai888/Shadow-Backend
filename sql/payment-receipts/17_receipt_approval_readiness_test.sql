-- Read-only test fixtures. No payment/order inserts or updates.
with fixture as (
 select '{"status":"exact_candidate","bank":{"amountMinor":1200,"currency":"USD"}}'::jsonb m,
 '2026-01-01 00:00:00+00'::timestamptz created, '2026-01-01 00:05:00+00'::timestamptz paid
), cases as (
 select 'exact candidate still manual' test, public.shadow_receipt_approval_checks_v1(m,1200,'pending',null,null,created,paid,false,true) r,'candidate_manual_review' expected from fixture
 union all select 'wrong order amount',public.shadow_receipt_approval_checks_v1(m,1201,'pending',null,null,created,paid,false,true),'order_amount_review' from fixture
 union all select 'missing order amount',public.shadow_receipt_approval_checks_v1(m,null,'pending',null,null,created,paid,false,true),'order_amount_review' from fixture
 union all select 'wrong currency',public.shadow_receipt_approval_checks_v1(jsonb_set(m,'{bank,currency}','"KHR"'),1200,'pending',null,null,created,paid,false,true),'order_amount_review' from fixture
 union all select 'paid order',public.shadow_receipt_approval_checks_v1(m,1200,'paid',null,null,created,paid,false,true),'order_state_review' from fixture
 union all select 'paid timestamp',public.shadow_receipt_approval_checks_v1(m,1200,'pending',paid,null,created,paid,false,true),'order_state_review' from fixture
 union all select 'existing payment reference',public.shadow_receipt_approval_checks_v1(m,1200,'pending',null,'00123',created,paid,false,true),'order_state_review' from fixture
 union all select 'payment before order',public.shadow_receipt_approval_checks_v1(m,1200,'pending',null,null,paid,created,false,true),'payment_time_review' from fixture
 union all select 'missing bank time',public.shadow_receipt_approval_checks_v1(m,1200,'pending',null,null,created,null,false,true),'payment_time_review' from fixture
 union all select 'wrong scope',public.shadow_receipt_approval_checks_v1(m,1200,'pending',null,null,created,paid,false,false),'scope_review' from fixture
 union all select 'unknown scope',public.shadow_receipt_approval_checks_v1(m,1200,'pending',null,null,created,paid,false,null),'scope_review' from fixture
 union all select 'duplicate transaction',public.shadow_receipt_approval_checks_v1(m,1200,'pending',null,null,created,paid,true,true),'transaction_conflict' from fixture
 union all select 'unknown conflict',public.shadow_receipt_approval_checks_v1(m,1200,'pending',null,null,created,paid,null,true),'transaction_conflict' from fixture
 union all select 'fuzzy bank name',public.shadow_receipt_approval_checks_v1(jsonb_set(m,'{status}','"similar_name_review"'),1200,'pending',null,null,created,paid,false,true),'bank_match_review' from fixture
 union all select 'missing bank match',public.shadow_receipt_approval_checks_v1(null,1200,'pending',null,null,created,paid,false,true),'bank_match_review' from fixture
), results as (
 select test, coalesce(r->>'status'=expected and r->'canAutoApprove'='false'::jsonb and r->'paymentApproved'='false'::jsonb,false) ok from cases
 union all select 'anon denied',not has_function_privilege('anon','public.shadow_receipt_approval_readiness_v1(uuid,text)','EXECUTE')
 union all select 'authenticated denied',not has_function_privilege('authenticated','public.shadow_receipt_approval_readiness_v1(uuid,text)','EXECUTE')
 union all select 'backend allowed',has_function_privilege('service_role','public.shadow_receipt_approval_readiness_v1(uuid,text)','EXECUTE')
 union all select 'backend cannot invoke internal checks',not has_function_privilege('service_role','public.shadow_receipt_approval_checks_v1(jsonb,numeric,text,timestamptz,text,timestamptz,timestamptz,boolean,boolean)','EXECUTE')
)
select test,case when ok then 'PASS' else 'FAIL' end result from results;
