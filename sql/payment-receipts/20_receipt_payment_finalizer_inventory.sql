-- READ ONLY. Inventory deployed payment schema and candidate database writers.
-- No user records, transaction IDs, credentials, or function bodies returned.
-- This is a discovery report, not proof that a finalizer is safe or exhaustive.
-- Share the result CSV before integrating any payment finalizer.
with targets(table_name) as (values
 ('author_preorder_orders'),('author_preorder_order_items'),
 ('author_preorder_fee_ledger'),('author_preorder_campaigns'),
 ('author_preorder_books'),('telegram_payments'),('payment_transactions'),
 ('shadow_mall_orders'),('author_store_orders'),('shadow_receipt_transaction_claims_v1')
), columns_report as (
 select 'column' section, t.table_name object_name, a.attname item,
  format_type(a.atttypid,a.atttypmod)||case when a.attnotnull then ' NOT NULL' else ' NULLABLE' end detail
 from targets t join pg_class c on c.relname=t.table_name
 join pg_namespace n on n.oid=c.relnamespace and n.nspname='public'
 join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
), table_report as (
 select 'table' section,table_name object_name,'exists' item,
  case when to_regclass(format('public.%I',table_name)) is null then 'MISSING' else 'PRESENT' end detail from targets
), functions_report as (
 select 'candidate_function' section, n.nspname||'.'||p.proname object_name,
  pg_get_function_identity_arguments(p.oid) item,
  concat('security_definer=',p.prosecdef, '; service_role_execute=',has_function_privilege('service_role',p.oid,'EXECUTE'),
    '; references_preorder=',p.prosrc ilike '%author_preorder_orders%',
    '; references_bank=',p.prosrc ilike '%telegram_payments%',
    '; references_shared_claim=',p.prosrc ilike '%shadow_receipt_claim_internal_v1%') detail
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.prokind='f' and (
   p.proname in ('release_payment_from_telegram','release_premium_payment_from_telegram')
   or (p.proname ilike '%preorder%' or p.proname ilike '%pre_order%')
   or p.prosrc ilike '%author_preorder_orders%'
   or (p.prosrc ilike '%telegram_payments%' and
     (p.prosrc ilike '%payment_transactions%' or p.prosrc ilike '%shadow_mall_orders%' or p.prosrc ilike '%author_store_orders%'))
 )
), constraints_report as (
 select 'constraint' section,t.table_name object_name,co.conname item,
  case co.contype when 'p' then 'PRIMARY KEY' when 'u' then 'UNIQUE' when 'c' then 'CHECK' when 'f' then 'FOREIGN KEY' when 'x' then 'EXCLUSION' else co.contype::text end detail
 from targets t join pg_class c on c.relname=t.table_name
 join pg_namespace n on n.oid=c.relnamespace and n.nspname='public'
 join pg_constraint co on co.conrelid=c.oid
), triggers_report as (
 select 'trigger' section,t.table_name object_name,tr.tgname item,
  concat(pn.nspname,'.',p.proname,'; enabled=',tr.tgenabled) detail
 from targets t join pg_class c on c.relname=t.table_name
 join pg_namespace n on n.oid=c.relnamespace and n.nspname='public'
 join pg_trigger tr on tr.tgrelid=c.oid and not tr.tgisinternal
 join pg_proc p on p.oid=tr.tgfoid join pg_namespace pn on pn.oid=p.pronamespace
)
select * from table_report union all select * from columns_report
union all select * from functions_report union all select * from constraints_report
union all select * from triggers_report order by section,object_name,item;
