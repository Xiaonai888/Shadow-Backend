-- Metadata only. Run separately. No product data, private storage URLs, or payment records.
-- Look for a canonical story-product relationship. A title/name match is not proof.
SELECT 'COLUMN' category,c.relname||'.'||a.attname item,format_type(a.atttypid,a.atttypmod) detail
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
WHERE n.nspname='public' AND a.attnum>0 AND NOT a.attisdropped AND (c.relname='author_store_products' OR (c.relname ~* '(story.*(pdf|product)|(pdf|product).*story)' AND a.attname ~* '(id|status|type|price)'))
UNION ALL
SELECT 'FOREIGN_KEY',c.relname||'.'||k.conname,pg_get_constraintdef(k.oid)
FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND k.contype='f' AND (k.conrelid=to_regclass('public.author_store_products') OR k.confrelid=to_regclass('public.author_store_products'))
ORDER BY category,item;
