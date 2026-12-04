-- Read-only catalog checks. No real payments or provider requests.
with f as (
 select p.* from pg_catalog.pg_proc p where p.oid=to_regprocedure('public.shadow_receipt_provider_context_v1(uuid)')
), checks as (
 select '01 function exists' as test, exists(select 1 from f) as ok
 union all select '02 stable function',exists(select 1 from f where provolatile='s')
 union all select '03 security definer',exists(select 1 from f where prosecdef)
 union all select '04 returns jsonb',exists(select 1 from f where prorettype='jsonb'::regtype)
 union all select '05 restricted search_path',exists(select 1 from f where 'search_path=""'=any(proconfig) or 'search_path='=any(proconfig))
 union all select '06 anon denied',exists(select 1 from f where not has_function_privilege('anon',oid,'EXECUTE'))
 union all select '07 authenticated denied',exists(select 1 from f where not has_function_privilege('authenticated',oid,'EXECUTE'))
 union all select '08 service role granted',exists(select 1 from f where has_function_privilege('service_role',oid,'EXECUTE'))
 union all select '09 public denied',exists(select 1 from f where not exists(select 1 from aclexplode(coalesce(proacl,acldefault('f',proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE'))
 union all select '10 receipt bindings present',to_regclass('public.shadow_receipt_order_bindings_v1') is not null
 union all select '11 payment intents present',to_regclass('public.author_preorder_payment_intents') is not null
 union all select '12 existing finalizers present',to_regprocedure('public.author_preorder_finalize_paid(uuid,text,timestamptz)') is not null and to_regprocedure('public.author_preorder_finalize_held_paid(uuid,text,timestamptz)') is not null and to_regprocedure('public.author_preorder_finalize_multivolume_paid(uuid,text,timestamptz)') is not null
)
select test,case when ok then 'PASS' else 'FAIL' end as result from checks order by test;
