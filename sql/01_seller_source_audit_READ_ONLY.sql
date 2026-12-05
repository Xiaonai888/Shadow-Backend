-- Shadow Seller Store | Batch 01 | Run first in Supabase SQL Editor.
-- Metadata only. No customer rows, credentials, financial records or writes.
WITH required_columns(table_name,column_name,type_name) AS (
 VALUES ('users','id','uuid'),('stories','id','uuid'),('stories','user_id','uuid'),
 ('episodes','story_id','uuid'),('episodes','id','uuid')
), col_checks AS (
 SELECT 'COLUMN' AS kind, r.table_name||'.'||r.column_name AS item,
 CASE WHEN a.attnum IS NULL THEN 'MISSING' WHEN a.atttypid=to_regtype(r.type_name) THEN 'PASS' ELSE 'FAIL' END AS status,
 coalesce(format_type(a.atttypid,a.atttypmod),'missing') AS detail
 FROM required_columns r LEFT JOIN pg_attribute a ON a.attrelid=to_regclass('public.'||r.table_name)
 AND a.attname=r.column_name AND a.attnum>0 AND NOT a.attisdropped
), required_objects(name) AS (
 VALUES ('shadow_referral_policy_v1'),('shadow_referral_codes_v1'),('shadow_referral_links_v1'),
 ('shadow_referral_wallets_v1'),('shadow_referral_ledger_v1'),('shadow_referral_commissions_v1'),
 ('episode_unlock_transactions')
), obj_checks AS (
 SELECT 'TABLE' AS kind,name AS item,CASE WHEN to_regclass('public.'||name) IS NULL THEN 'MISSING' ELSE 'PASS' END AS status,
 'Existing integration dependency; no changes in batch 01' AS detail FROM required_objects
), fn_checks AS (
 SELECT 'FUNCTION' AS kind, x.sig AS item, CASE WHEN to_regprocedure(x.sig) IS NULL THEN 'MISSING' ELSE 'PASS' END AS status,
 'Future commission integration dependency' AS detail FROM (VALUES
 ('public.shadow_referral_active_referrer_v1(uuid,timestamptz)'),
 ('public.shadow_referral_record_commission_v1(text,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean)')) x(sig)
), existing AS (
 SELECT 'SOURCE_METADATA' AS kind,c.relname||'.'||a.attname AS item,'INFO' AS status,format_type(a.atttypid,a.atttypmod) AS detail
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
 WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m') AND a.attnum>0 AND NOT a.attisdropped
 AND (c.relname IN ('stories','episodes','episode_unlock_transactions') OR c.relname ~* '(pdf.*(order|purchase|payment)|author_store.*(pdf|order)|referral_policy)')
), collision AS (
 SELECT 'SELLER_OBJECT' AS kind,c.relname AS item,'INFO' AS status,'Existing object: inspect before installing; do not overwrite' AS detail
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname LIKE 'shadow_seller_%'
)
SELECT * FROM col_checks UNION ALL SELECT * FROM obj_checks UNION ALL SELECT * FROM fn_checks
UNION ALL SELECT * FROM existing UNION ALL SELECT * FROM collision ORDER BY kind,item;
