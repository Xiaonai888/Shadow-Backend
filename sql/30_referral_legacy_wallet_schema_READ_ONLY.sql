-- Shadow Referral V1 / Batch 13. Catalog only; no customer data or writes.
-- Export the result as CSV. Includes exact column types, defaults, constraints,
-- indexes, RLS and triggers for the existing wallet / unlock / income sources.
WITH candidates AS (
 SELECT c.oid, n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m')
 AND c.relname !~* '^shadow_referral_'
 AND (c.relname ~* '(wallet|diamond|coin|voucher|credit|balance|unlock|episode|chapter|earning|income|sale|refund|ledger|transaction|payout|withdraw|payment_method|reward|profile|promotion|discount|top.?up)' OR c.relname IN ('users','stories','authors','readers'))
), report AS (
 SELECT 'TABLE'::text AS kind, c.nspname||'.'||c.relname AS object_name, ''::text AS item,
 'RLS='||c.relrowsecurity||'; FORCE_RLS='||c.relforcerowsecurity AS detail FROM candidates c
 UNION ALL SELECT 'COLUMN',c.nspname||'.'||c.relname,a.attname,
 pg_catalog.format_type(a.atttypid,a.atttypmod)||CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
 ||CASE WHEN a.attidentity<>'' THEN ' IDENTITY' ELSE '' END
 ||CASE WHEN a.attgenerated<>'' THEN ' GENERATED' ELSE '' END
 ||coalesce(' DEFAULT '||pg_catalog.pg_get_expr(d.adbin,d.adrelid),'')
 FROM candidates c JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
 LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
 UNION ALL SELECT 'CONSTRAINT',c.nspname||'.'||c.relname,k.conname,pg_catalog.pg_get_constraintdef(k.oid)
 FROM candidates c JOIN pg_catalog.pg_constraint k ON k.conrelid=c.oid
 UNION ALL SELECT 'INDEX',c.nspname||'.'||c.relname,i.indexrelid::regclass::text,pg_catalog.pg_get_indexdef(i.indexrelid)
 FROM candidates c JOIN pg_catalog.pg_index i ON i.indrelid=c.oid
 UNION ALL SELECT 'TRIGGER',c.nspname||'.'||c.relname,t.tgname,pg_catalog.pg_get_triggerdef(t.oid)||'; enabled='||t.tgenabled::text
 FROM candidates c JOIN pg_catalog.pg_trigger t ON t.tgrelid=c.oid AND NOT t.tgisinternal
 UNION ALL SELECT 'VIEW',c.nspname||'.'||c.relname,'definition',pg_catalog.pg_get_viewdef(c.oid,true)
 FROM candidates c JOIN pg_catalog.pg_class pc ON pc.oid=c.oid AND pc.relkind IN ('v','m')
)
SELECT kind,object_name,item,detail FROM report ORDER BY object_name,kind,item;
