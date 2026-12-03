-- Read-only structural / permission checks; no real order or payment mutation.
-- Run after 14. These do not replace a fixture-based concurrent binding test.
with checks(label, ok) as (
 values
 ('binding table exists',to_regclass('public.shadow_receipt_order_bindings_v1') is not null),
 ('order table exists',to_regclass('public.author_preorder_orders') is not null),
 ('order fields present',(select count(*)=7 from information_schema.columns where table_schema='public' and table_name='author_preorder_orders' and column_name in ('id','buyer_user_id','author_page_id','campaign_id','total_usd','payment_status','paid_at'))),
 ('RLS enabled',coalesce((select relrowsecurity from pg_catalog.pg_class where oid=to_regclass('public.shadow_receipt_order_bindings_v1')),false)),
 ('one binding per receipt',exists(select 1 from pg_catalog.pg_constraint where conrelid=to_regclass('public.shadow_receipt_order_bindings_v1') and contype='p' and pg_get_constraintdef(oid)='PRIMARY KEY (submission_id)')),
 ('foreign keys present',(select count(*)=2 from pg_catalog.pg_constraint where conrelid=to_regclass('public.shadow_receipt_order_bindings_v1') and contype='f')),
 ('binding RPC exists',to_regprocedure('public.shadow_receipt_bind_order_v1(uuid,uuid,uuid)') is not null),
 ('RPC security definer',coalesce((select prosecdef from pg_catalog.pg_proc where oid=to_regprocedure('public.shadow_receipt_bind_order_v1(uuid,uuid,uuid)')),false)),
 ('anon cannot execute',coalesce(not has_function_privilege('anon',to_regprocedure('public.shadow_receipt_bind_order_v1(uuid,uuid,uuid)')::oid,'EXECUTE'),false)),
 ('authenticated cannot execute',coalesce(not has_function_privilege('authenticated',to_regprocedure('public.shadow_receipt_bind_order_v1(uuid,uuid,uuid)')::oid,'EXECUTE'),false)),
 ('backend can execute',coalesce(has_function_privilege('service_role',to_regprocedure('public.shadow_receipt_bind_order_v1(uuid,uuid,uuid)')::oid,'EXECUTE'),false)),
 ('backend cannot write binding directly',coalesce(not has_table_privilege('service_role',to_regclass('public.shadow_receipt_order_bindings_v1')::oid,'INSERT,UPDATE,DELETE,TRUNCATE'),false))
)
select label as test,case when ok then 'PASS' else 'FAIL' end as result from checks;
