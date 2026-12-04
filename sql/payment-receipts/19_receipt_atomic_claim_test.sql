-- Read-only structural/permission checks. Does not create a real claim,
-- update an order, send money, or test concurrent execution in production.
-- Run after 18. A PASS here does not certify payment finalization.
with f as (
 select to_regprocedure('public.shadow_receipt_claim_internal_v1(text,text,text,uuid)') oid
), ledger as (
 select to_regclass('public.shadow_receipt_transaction_claims_v1') oid
), checks as (
 select 'internal claim function exists' test, (select oid is not null from f) ok
 union all select 'ledger exists',(select oid is not null from ledger)
 union all select 'function security invoker',coalesce((select not prosecdef from pg_proc where oid=(select oid from f)),false)
 union all select 'function volatile',coalesce((select provolatile='v' from pg_proc where oid=(select oid from f)),false)
 union all select 'ledger RLS',coalesce((select relrowsecurity from pg_class where oid=(select oid from ledger)),false)
 union all select 'transaction unique',exists(select 1 from pg_constraint where conrelid=(select oid from ledger) and contype in ('p','u') and pg_get_constraintdef(oid) in ('PRIMARY KEY (trx_id)','UNIQUE (trx_id)'))
 union all select 'order unique',exists(select 1 from pg_constraint where conrelid=(select oid from ledger) and contype='u' and pg_get_constraintdef(oid)='UNIQUE (order_scope, order_id)')
 union all select 'receipt unique',exists(select 1 from pg_constraint where conrelid=(select oid from ledger) and contype='u' and pg_get_constraintdef(oid)='UNIQUE (submission_id)')
 union all select role_name||' cannot execute claim',coalesce(not has_function_privilege(role_name,(select oid from f),'EXECUTE'),false) from (values('anon'),('authenticated'),('service_role')) roles(role_name)
 union all select role_name||' cannot mutate ledger',coalesce(not (has_table_privilege(role_name,(select oid from ledger),'INSERT') or has_table_privilege(role_name,(select oid from ledger),'UPDATE') or has_table_privilege(role_name,(select oid from ledger),'DELETE') or has_table_privilege(role_name,(select oid from ledger),'TRUNCATE')),false) from (values('anon'),('authenticated'),('service_role')) roles(role_name)
)
select test,case when ok then 'PASS' else 'FAIL' end result from checks;
