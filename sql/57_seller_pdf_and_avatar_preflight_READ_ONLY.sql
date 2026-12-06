-- Metadata only: no purchase changes, no private row contents. Run in Supabase SQL Editor.
BEGIN READ ONLY;
SELECT 'COLUMN' AS category,c.relname||'.'||a.attname AS item,format_type(a.atttypid,a.atttypmod) AS detail
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
WHERE n.nspname='public' AND a.attnum>0 AND NOT a.attisdropped
AND (c.relname='author_store_products' OR c.relname ~* '(author_store.*(order|pdf)|story.*(pdf|product)|(pdf|product).*story)')
AND a.attname ~* '(id|status|type|price|amount|discount|paid|currency|published|active|deleted|created|updated|source|refund|grant|unlock)'
UNION ALL
SELECT 'FOREIGN_KEY',c.relname||'.'||k.conname,pg_get_constraintdef(k.oid)
FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND k.contype='f' AND (k.conrelid=to_regclass('public.author_store_products') OR k.confrelid=to_regclass('public.author_store_products') OR c.relname ~* '(story.*(pdf|product)|(pdf|product).*story)')
UNION ALL
SELECT 'FUNCTION',p.proname,pg_get_function_identity_arguments(p.oid)||' | '||pg_get_function_result(p.oid)
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~* '(pdf.*(purchase|order|refund|settle|grant)|author_store.*(payment|settle|refund)|seller_avatar|seller_settle_commission)'
UNION ALL
SELECT 'AVATAR_TABLE','shadow_seller_avatar_assets_v1',CASE WHEN to_regclass('public.shadow_seller_avatar_assets_v1') IS NULL THEN 'MISSING' ELSE 'EXISTS' END
ORDER BY category,item;
ROLLBACK;
