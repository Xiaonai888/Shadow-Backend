-- Targeted canonical PDF payment metadata. No payment rows, secrets or function bodies.
-- Include all income/price precision and existing payment triggers; distinguish
-- real tables from indexes. One result set for the final transaction design.
WITH rels AS (
 SELECT c.oid,c.relname,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m')
 AND (c.relname IN ('author_store_orders','author_store_order_items','author_store_products','author_store_pdf_manual_settlements','shadow_binance_purchase_orders','shadow_referral_wallets_v1','shadow_referral_policy_v1','author_earnings')
 OR c.relname ~* '(author_store.*(income|withdraw|grant|access|refund|settle|sales_report)|diamond.*(rate|config)|pdf.*(grant|entitlement|purchase|refund))')
), result AS (
 SELECT 'COLUMN'::text category,r.relname||'.'||a.attname item,format_type(a.atttypid,a.atttypmod)||CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END detail
 FROM rels r JOIN pg_attribute a ON a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped
 WHERE a.attname ~* '(id|status|amount|price|fee|income|rate|currency|diamond|quantity|paid|created|updated|refund|source|grant|unlock|payload|metadata|discount|payout|withdraw|balance|proof|verified)'
 UNION ALL SELECT 'CONSTRAINT',r.relname||'.'||k.conname,pg_get_constraintdef(k.oid) FROM rels r JOIN pg_constraint k ON k.conrelid=r.oid WHERE k.contype IN ('p','u','f','c')
 UNION ALL SELECT 'TRIGGER',r.relname||'.'||t.tgname,pg_get_triggerdef(t.oid) FROM rels r JOIN pg_trigger t ON t.tgrelid=r.oid AND NOT t.tgisinternal
 UNION ALL SELECT 'INDEX',r.relname||'.'||i.relname,pg_get_indexdef(x.indexrelid) FROM rels r JOIN pg_index x ON x.indrelid=r.oid JOIN pg_class i ON i.oid=x.indexrelid WHERE x.indisunique
 UNION ALL SELECT 'RPC',p.proname,pg_get_function_identity_arguments(p.oid)||' | '||pg_get_function_result(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~* '(author_store.*(pay|income|refund|withdraw|settle)|pdf.*(purchase|grant|refund|settle)|diamond.*rate|seller_settle_commission|seller_reverse_settlement)'
) SELECT * FROM result ORDER BY category,item;
