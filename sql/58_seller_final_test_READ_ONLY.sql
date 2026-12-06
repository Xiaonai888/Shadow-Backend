-- Shadow Seller Store / Affiliate: consolidated pre-release audit.
-- One result set (category, item, status, detail). No DDL, DML, real payment,
-- user creation, feature activation or repair. Metadata and aggregate reads only.
-- Based on Shadow-Backend main f9f6b56aa35d6dfea08f17acccfd4c9650d0d5da.
-- Missing objects are reported, not automatically created.
-- Batch 45: accept the existing exact non-null unique index; do not create another.
WITH seller_tables(name) AS (VALUES
 ('shadow_seller_policy_v1'),('shadow_seller_stores_v1'),
 ('shadow_seller_books_v1'),('shadow_seller_categories_v1'),('shadow_seller_category_books_v1'),
 ('shadow_seller_attributions_v1'),('shadow_seller_commissions_v1'),('shadow_seller_commission_reversals_v1'),
 ('shadow_seller_wallet_credits_v1'),('shadow_seller_wallet_reversals_v1'),
 ('shadow_seller_admin_actions_v1'),('shadow_seller_guest_sessions_v1'),('shadow_seller_guest_touches_v1'),
 ('shadow_seller_avatar_assets_v1')
), deps(name) AS (VALUES
 ('users'),('stories'),('episodes'),('author_pages'),('admin_users'),('author_earnings'),('author_store_products'),
 ('shadow_referral_policy_v1'),('shadow_referral_codes_v1'),('shadow_referral_links_v1'),
 ('shadow_referral_commissions_v1'),('shadow_referral_wallets_v1'),('shadow_referral_ledger_v1'),
 ('shadow_referral_paid_unlock_evidence_v1')
), funcs(sig,server) AS (VALUES
 ('shadow_seller_require_enabled_v1()',false),
 ('shadow_seller_lock_owned_store_v1(uuid,uuid)',false),
 ('shadow_seller_create_store_v1(uuid,text,text,text,text)',false),
 ('shadow_seller_update_store_v1(uuid,uuid,text,text,text)',false),
 ('shadow_seller_save_book_v1(uuid,uuid,uuid,text,text,integer,uuid[],boolean)',false),
 ('shadow_seller_remove_book_v1(uuid,uuid,uuid)',false),
 ('shadow_seller_save_category_v1(uuid,uuid,uuid,text,integer)',false),
 ('shadow_seller_remove_category_v1(uuid,uuid,uuid)',false),
 ('shadow_seller_lock_buyer_v1(uuid)',false),
 ('shadow_seller_record_click_v1(uuid,uuid,uuid,text,boolean)',false),
 ('shadow_seller_record_interest_v1(uuid,uuid,uuid,boolean)',false),
 ('shadow_seller_activate_attribution_v1(uuid,uuid,uuid,boolean)',false),
 ('shadow_seller_expire_attributions_v1(integer)',false),
 ('shadow_seller_commission_amount_v1(text,text,numeric,numeric,numeric)',false),
 ('shadow_seller_resolve_commission_v1(text,text,uuid,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean,boolean)',false),
 ('shadow_seller_wallet_quote_v1(text,numeric,numeric)',false),
 ('shadow_seller_wallet_reversal_delta_v1(numeric,numeric,numeric,numeric,numeric)',false),
 ('shadow_seller_settle_commission_v1(text,text,uuid,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean,boolean,numeric,text)',false),
 ('shadow_seller_reverse_settlement_v1(text,text,text,numeric)',false),
 ('shadow_seller_finance_overview_v1(uuid)',false),
 ('shadow_seller_finance_history_v1(uuid,integer)',false),
 ('shadow_seller_admin_status_v1(uuid,uuid,text,text,text)',false),
 ('shadow_seller_remember_guest_v1(text,timestamptz,uuid,uuid,boolean)',false),
 ('shadow_seller_claim_guest_v1(text,uuid,uuid,text,boolean)',false),
 ('shadow_seller_purge_guests_v1(integer)',false),
 ('shadow_seller_read_server_v1(text,uuid,integer)',true),
 ('shadow_seller_catalog_server_v1(text,uuid,uuid,jsonb)',true),
 ('shadow_seller_story_eligible_v1(uuid,uuid)',false),
 ('shadow_seller_story_catalog_server_v1(text,uuid,uuid,jsonb)',true),
 ('shadow_seller_public_server_v1(text,uuid,uuid)',true),
 ('shadow_seller_guest_click_server_v1(text,uuid,text,timestamptz)',true),
 ('shadow_seller_guest_claim_server_v1(uuid,uuid,text)',true),
 ('shadow_seller_reader_tracking_server_v1(text,uuid,uuid,text,uuid,timestamptz)',true),
 ('shadow_seller_episode_funding_proof_v1(public.author_earnings)',false),
 ('shadow_seller_prepare_episode_earning_v1(public.author_earnings)',false),
 ('shadow_seller_write_episode_earning_v1(public.author_earnings)',false),
 ('shadow_seller_insert_author_earnings_v1(jsonb)',true),
 ('shadow_seller_admin_store_snapshot_v1(uuid)',false),
 ('shadow_seller_admin_read_server_v1(text,uuid,integer,text,text)',true),
 ('shadow_seller_admin_income_server_v1(uuid,text,integer)',true),
 ('shadow_seller_admin_status_server_v1(uuid,uuid,text,text,text)',true),
 ('shadow_seller_avatar_server_v1(text,uuid,text,text)',true),
 ('shadow_seller_avatar_update_server_v1(uuid,uuid,jsonb)',true)
), dep_funcs(sig) AS (VALUES
 ('shadow_referral_active_referrer_v1(uuid,timestamptz)'),
 ('shadow_referral_apply_ledger_v1(uuid,text,text,numeric,numeric)'),
 ('shadow_referral_page_offset_v1(integer)'),
 ('shadow_referral_record_commission_v1(text,uuid,uuid,numeric,numeric,numeric,timestamptz,boolean)'),
 ('shadow_referral_insert_author_earnings_v1(jsonb)'),
 ('shadow_referral_require_funding_tracking_v1()'),
 ('shadow_referral_write_proven_earning_v1(public.author_earnings)')
), t AS (
 SELECT e.name,c.* FROM seller_tables e LEFT JOIN pg_catalog.pg_class c ON c.oid=to_regclass('public.'||e.name)
), f AS (
 SELECT e.sig,e.server,p.* FROM funcs e LEFT JOIN pg_catalog.pg_proc p ON p.oid=CASE WHEN e.sig LIKE '%public.author_earnings%' AND to_regclass('public.author_earnings') IS NULL THEN NULL ELSE to_regprocedure('public.'||e.sig) END
), required_columns(rel,cols) AS (VALUES
 ('shadow_seller_policy_v1',ARRAY['id','enabled','episode_commission_bps','pdf_commission_bps','combined_commission_cap_bps','referral_priority','book_limit','active_days','author_eligibility_mode','seller_discount_eligibility_mode']),
 ('shadow_seller_stores_v1',ARRAY['id','owner_user_id','avatar_url']),
 ('shadow_seller_books_v1',ARRAY['store_id']),
 ('shadow_seller_avatar_assets_v1',ARRAY['store_id','owner_user_id','public_url']),
 ('shadow_seller_commissions_v1',ARRAY['id','sale_kind','source_key','buyer_user_id','story_id','author_user_id','seller_user_id','currency','paid_amount','original_author_amount','commission_amount','net_author_amount']),
 ('shadow_seller_wallet_credits_v1',ARRAY['commission_id','seller_user_id','currency','credited_diamonds','ledger_source_key']),
 ('shadow_seller_commission_reversals_v1',ARRAY['id','commission_id']),
 ('shadow_seller_wallet_reversals_v1',ARRAY['reversal_id','commission_id','reversed_diamonds','ledger_source_key']),
 ('shadow_referral_ledger_v1',ARRAY['user_id','event_kind','source_key','balance_delta','reserved_delta']),
 ('shadow_referral_commissions_v1',ARRAY['source_unlock_key']),
 ('author_earnings',ARRAY['unlock_transaction_id','reader_id','story_id','author_user_id','paid_diamonds','author_earned_diamonds','metadata'])
), col_ready AS (
 SELECT r.rel, NOT EXISTS(SELECT 1 FROM unnest(r.cols) AS x(col) WHERE NOT EXISTS(
  SELECT 1 FROM pg_attribute a WHERE a.attrelid=to_regclass('public.'||r.rel) AND a.attname=x.col AND a.attnum>0 AND NOT a.attisdropped)) AS ok FROM required_columns r
), quotes(item,kind,mode,original,paid,author_amount,wanted) AS (VALUES
 ('episode_10_percent','episode','same_as_referral',100::numeric,90::numeric,63::numeric,9::numeric),
 ('50_percent_discount_excluded','episode','same_as_referral',100,50,35,0),
 ('free_unlock_excluded','episode','same_as_referral',100,0,0,0),
 ('insufficient_author_share','episode','same_as_referral',100,90,8,0),
 ('pdf_10_percent_after_discount','pdf','all_positive_paid',5,3.99,3,0.399),
 ('unconfirmed_policy_excluded','episode','unconfirmed',100,90,63,0)
), math_queries(item,sig,sql_text) AS (
 SELECT item,'shadow_seller_commission_amount_v1(text,text,numeric,numeric,numeric)',format('SELECT 1 AS ok WHERE public.shadow_seller_commission_amount_v1(%L,%L,%L::numeric,%L::numeric,%L::numeric)=%L::numeric',kind,mode,original,paid,author_amount,wanted) FROM quotes
 UNION ALL SELECT 'diamond_identity','shadow_seller_wallet_quote_v1(text,numeric,numeric)',$q$SELECT 1 AS ok WHERE public.shadow_seller_wallet_quote_v1('DIAMOND',0.8,NULL)=0.8$q$
 UNION ALL SELECT 'usd_conversion_hypothetical_rate','shadow_seller_wallet_quote_v1(text,numeric,numeric)',$q$SELECT 1 AS ok WHERE public.shadow_seller_wallet_quote_v1('USD',0.399,0.01)=39.9$q$
 UNION ALL SELECT 'usd_conversion_rounding','shadow_seller_wallet_quote_v1(text,numeric,numeric)',$q$SELECT 1 AS ok WHERE public.shadow_seller_wallet_quote_v1('USD',0.1,0.03)=3.33333333$q$
 UNION ALL SELECT 'partial_refund_rounding','shadow_seller_wallet_reversal_delta_v1(numeric,numeric,numeric,numeric,numeric)',$q$SELECT 1 AS ok WHERE public.shadow_seller_wallet_reversal_delta_v1(1,3,1,1,0.33333333)=0.33333334$q$
), data_queries(item,needed,sql_text) AS (VALUES
 ('store_book_cap_100',ARRAY['shadow_seller_books_v1'],$q$SELECT count(*) n FROM (SELECT store_id FROM public.shadow_seller_books_v1 GROUP BY store_id HAVING count(*)>100) x$q$),
 ('duplicate_store_owner',ARRAY['shadow_seller_stores_v1'],$q$SELECT count(*) n FROM (SELECT owner_user_id FROM public.shadow_seller_stores_v1 GROUP BY owner_user_id HAVING count(*)>1) x$q$),
 ('commission_math_or_self_purchase',ARRAY['shadow_seller_commissions_v1'],$q$SELECT count(*) n FROM public.shadow_seller_commissions_v1 c WHERE c.commission_amount IS DISTINCT FROM c.paid_amount*0.10 OR c.net_author_amount IS DISTINCT FROM c.original_author_amount-c.commission_amount OR c.buyer_user_id=c.seller_user_id$q$),
 ('duplicate_commission_source',ARRAY['shadow_seller_commissions_v1'],$q$SELECT count(*) n FROM (SELECT sale_kind,source_key FROM public.shadow_seller_commissions_v1 GROUP BY sale_kind,source_key HAVING count(*)>1) x$q$),
 ('missing_or_mismatched_wallet_credit',ARRAY['shadow_seller_commissions_v1','shadow_seller_wallet_credits_v1'],$q$SELECT count(*) n FROM public.shadow_seller_commissions_v1 c LEFT JOIN public.shadow_seller_wallet_credits_v1 w ON w.commission_id=c.id WHERE w.commission_id IS NULL OR w.seller_user_id IS DISTINCT FROM c.seller_user_id OR w.currency IS DISTINCT FROM c.currency$q$),
 ('missing_or_mismatched_credit_ledger',ARRAY['shadow_seller_wallet_credits_v1','shadow_referral_ledger_v1'],$q$SELECT count(*) n FROM public.shadow_seller_wallet_credits_v1 w WHERE NOT EXISTS(SELECT 1 FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=w.seller_user_id AND l.event_kind='commission' AND l.source_key=w.ledger_source_key AND l.balance_delta=w.credited_diamonds AND l.reserved_delta=0)$q$),
 ('double_referral_and_seller_episode_commission',ARRAY['shadow_seller_commissions_v1','shadow_referral_commissions_v1'],$q$SELECT count(*) n FROM public.shadow_seller_commissions_v1 c WHERE c.sale_kind='episode' AND EXISTS(SELECT 1 FROM public.shadow_referral_commissions_v1 r WHERE r.source_unlock_key=c.source_key)$q$),
 ('missing_or_mismatched_episode_earning',ARRAY['shadow_seller_commissions_v1','author_earnings'],$q$SELECT count(*) n FROM public.shadow_seller_commissions_v1 c WHERE c.sale_kind='episode' AND NOT EXISTS(SELECT 1 FROM public.author_earnings e WHERE e.unlock_transaction_id::text=c.source_key AND e.reader_id=c.buyer_user_id AND e.story_id=c.story_id AND e.author_user_id=c.author_user_id AND e.paid_diamonds=c.paid_amount AND e.author_earned_diamonds=c.original_author_amount-c.commission_amount AND e.metadata->'shadow_seller_v1'->'commission_diamonds'=to_jsonb(c.commission_amount))$q$),
 ('missing_reversal_wallet_evidence',ARRAY['shadow_seller_commission_reversals_v1','shadow_seller_wallet_reversals_v1'],$q$SELECT count(*) n FROM public.shadow_seller_commission_reversals_v1 r LEFT JOIN public.shadow_seller_wallet_reversals_v1 w ON w.reversal_id=r.id AND w.commission_id=r.commission_id WHERE w.reversal_id IS NULL$q$),
 ('missing_reversal_ledger',ARRAY['shadow_seller_commissions_v1','shadow_seller_wallet_reversals_v1','shadow_referral_ledger_v1'],$q$SELECT count(*) n FROM public.shadow_seller_commissions_v1 c JOIN public.shadow_seller_wallet_reversals_v1 w ON w.commission_id=c.id WHERE w.reversed_diamonds>0 AND NOT EXISTS(SELECT 1 FROM public.shadow_referral_ledger_v1 l WHERE l.user_id=c.seller_user_id AND l.event_kind='commission_reversal' AND l.source_key=w.ledger_source_key AND l.balance_delta=-w.reversed_diamonds AND l.reserved_delta=0)$q$),
 ('avatar_wrong_owner_or_missing_registration',ARRAY['shadow_seller_stores_v1','shadow_seller_avatar_assets_v1'],$q$SELECT count(*) n FROM public.shadow_seller_stores_v1 s WHERE s.avatar_url IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.shadow_seller_avatar_assets_v1 a WHERE a.store_id=s.id AND a.owner_user_id=s.owner_user_id AND a.public_url=s.avatar_url)$q$)
), data_results AS MATERIALIZED (
 SELECT item,CASE WHEN NOT EXISTS(SELECT 1 FROM unnest(needed) x(rel) WHERE NOT EXISTS(SELECT 1 FROM col_ready c WHERE c.rel=x.rel AND c.ok))
 THEN (xpath('/table/row/n/text()',query_to_xml(sql_text,false,false,'')))[1]::text::bigint END AS anomalies FROM data_queries
), policy AS MATERIALIZED (
 SELECT CASE WHEN EXISTS(SELECT 1 FROM col_ready WHERE rel='shadow_seller_policy_v1' AND ok)
 THEN query_to_xml($q$SELECT enabled,episode_commission_bps,pdf_commission_bps,combined_commission_cap_bps,referral_priority,book_limit,active_days,author_eligibility_mode,seller_discount_eligibility_mode FROM public.shadow_seller_policy_v1 WHERE id=1$q$,false,false,'') END AS x
), checks AS (
 SELECT 'TABLE'::text category,name item,CASE WHEN oid IS NULL THEN 'MISSING' WHEN relkind NOT IN ('r','p') THEN 'FAIL' ELSE 'PASS' END status,'Seller table'::text detail FROM t
 UNION ALL SELECT 'TABLE_SECURITY',name,CASE WHEN oid IS NULL THEN 'MISSING' WHEN relrowsecurity AND relforcerowsecurity AND NOT has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT has_table_privilege('service_role',oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee=0) THEN 'PASS' ELSE 'FAIL' END,'Forced RLS; no browser access; no direct service-role writes' FROM t
 UNION ALL SELECT 'DEPENDENCY_TABLE',name,CASE WHEN to_regclass('public.'||name) IS NULL THEN 'MISSING' ELSE 'PASS' END,'Existing source or shared wallet' FROM deps
 UNION ALL SELECT 'DEPENDENCY_FUNCTION',sig,CASE WHEN sig LIKE '%public.author_earnings%' AND to_regclass('public.author_earnings') IS NULL THEN 'MISSING' WHEN to_regprocedure('public.'||sig) IS NULL THEN 'MISSING' ELSE 'PASS' END,'Existing referral dependency' FROM dep_funcs
 UNION ALL SELECT 'RPC_SECURITY',sig,CASE WHEN oid IS NULL THEN 'MISSING' WHEN prosecdef=server AND coalesce(proconfig @> ARRAY['search_path=pg_catalog'],false) AND has_function_privilege('service_role',oid,'EXECUTE')=server AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT has_function_privilege('authenticated',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') THEN 'PASS' ELSE 'FAIL' END,CASE WHEN server THEN 'Server-only definer RPC' ELSE 'Internal invoker function' END FROM f
 UNION ALL SELECT 'COLUMNS',rel,CASE WHEN ok THEN 'PASS' ELSE 'MISSING' END,'Columns needed for reconciliation' FROM col_ready
 UNION ALL SELECT 'POLICY','disabled_before_launch',CASE WHEN x IS NULL THEN 'MISSING' WHEN (xpath('/table/row/enabled/text()',x))[1]::text IN ('false','f') THEN 'PASS' ELSE 'REVIEW' END,coalesce(x::text,'Policy unavailable') FROM policy
 UNION ALL SELECT 'POLICY','commission_10_percent_and_cap',CASE WHEN x IS NULL THEN 'MISSING' WHEN (xpath('/table/row/episode_commission_bps/text()',x))[1]::text='1000' AND (xpath('/table/row/pdf_commission_bps/text()',x))[1]::text='1000' AND (xpath('/table/row/combined_commission_cap_bps/text()',x))[1]::text='1000' AND (xpath('/table/row/referral_priority/text()',x))[1]::text IN ('true','t') AND (xpath('/table/row/book_limit/text()',x))[1]::text='100' THEN 'PASS' ELSE 'FAIL' END,'10% each; combined cap 10%; referral priority; 100 books' FROM policy
 UNION ALL SELECT 'POLICY','launch_policy_choices',CASE WHEN x IS NULL THEN 'MISSING' WHEN (xpath('/table/row/author_eligibility_mode/text()',x))[1]::text='automatic' AND (xpath('/table/row/seller_discount_eligibility_mode/text()',x))[1]::text='same_as_referral' AND (xpath('/table/row/active_days/text()',x))[1]::text='365' THEN 'PASS' ELSE 'REVIEW' END,'Expected automatic participation, same-as-referral discount rule, 365 days; no changes made' FROM policy
 UNION ALL SELECT 'MATH',q.item,CASE WHEN p.oid IS NULL THEN 'MISSING' WHEN p.provolatile NOT IN ('i','s') OR p.prosecdef THEN 'REVIEW' WHEN cardinality(xpath('/table/row',query_to_xml(q.sql_text,false,false,'')))=1 THEN 'PASS' ELSE 'FAIL' END,'Existing pure calculation; hypothetical rate is not production rate' FROM math_queries q LEFT JOIN pg_proc p ON p.oid=to_regprocedure('public.'||q.sig)
 UNION ALL SELECT 'RECONCILIATION',item,CASE WHEN anomalies IS NULL THEN 'MISSING' WHEN anomalies=0 THEN 'PASS' ELSE 'REVIEW' END,coalesce(anomalies::text||' anomalies','Required columns missing; skipped') FROM data_results
 UNION ALL SELECT 'UNIQUE','canonical_author_earning_key',CASE WHEN EXISTS(SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attname='unlock_transaction_id' WHERE i.indrelid=to_regclass('public.author_earnings') AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive AND i.indnkeyatts=1 AND i.indkey[0]=a.attnum AND (i.indpred IS NULL OR regexp_replace(lower(pg_get_expr(i.indpred,i.indrelid)), '[[:space:]()]', '', 'g')='unlock_transaction_idisnotnull')) THEN 'PASS' ELSE 'REVIEW' END,'Unique canonical non-null unlock key; exact IS NOT NULL partial index accepted'
 UNION ALL SELECT 'UNIQUE',v.name,CASE WHEN c.oid IS NULL THEN 'MISSING' WHEN c.contype='u' AND c.convalidated THEN 'PASS' ELSE 'FAIL' END,'Idempotency constraint' FROM (VALUES ('shadow_seller_commissions_v1','shadow_seller_commission_source_once_v1'),('shadow_seller_commission_reversals_v1','shadow_seller_refund_source_once_v1')) v(rel,name) LEFT JOIN pg_constraint c ON c.conrelid=to_regclass('public.'||v.rel) AND c.conname=v.name
), pdf_meta AS (
 SELECT 'PDF_COLUMN'::text category,c.relname||'.'||a.attname item,'INFO'::text status,format_type(a.atttypid,a.atttypmod) detail FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m') AND a.attnum>0 AND NOT a.attisdropped AND (c.relname='author_store_products' OR c.relname ~* '(author_store.*(order|pdf)|story.*(pdf|product)|(pdf|product).*story)') AND a.attname ~* '(id|status|type|price|amount|discount|paid|currency|published|active|deleted|created|updated|source|refund|grant|unlock)'
 UNION ALL SELECT 'PDF_FOREIGN_KEY',c.relname||'.'||k.conname,'INFO',pg_get_constraintdef(k.oid) FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND k.contype='f' AND (k.conrelid=to_regclass('public.author_store_products') OR k.confrelid=to_regclass('public.author_store_products') OR c.relname ~* '(story.*(pdf|product)|(pdf|product).*story)')
 UNION ALL SELECT 'PDF_FUNCTION',p.proname,'INFO',pg_get_function_identity_arguments(p.oid)||' | '||pg_get_function_result(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname ~* '(pdf.*(purchase|order|refund|settle|grant)|author_store.*(payment|settle|refund)|seller_avatar|seller_settle_commission)'
), evidence AS (
 SELECT 'EVIDENCE'::text category,'seller_sales_checked'::text item,'INFO'::text status,CASE WHEN EXISTS(SELECT 1 FROM col_ready WHERE rel='shadow_seller_commissions_v1' AND ok) THEN (xpath('/table/row/n/text()',query_to_xml('SELECT count(*) n FROM public.shadow_seller_commissions_v1',false,false,'')))[1]::text ELSE 'MISSING' END detail
 UNION ALL SELECT 'EVIDENCE','pdf_sales_checked','INFO',CASE WHEN EXISTS(SELECT 1 FROM col_ready WHERE rel='shadow_seller_commissions_v1' AND ok) THEN (xpath('/table/row/n/text()',query_to_xml($q$SELECT count(*) n FROM public.shadow_seller_commissions_v1 WHERE sale_kind='pdf'$q$,false,false,'')))[1]::text ELSE 'MISSING' END
 UNION ALL SELECT 'RELEASE','pdf_canonical_purchase_integration','PENDING','SQL 36 returns pdf=null in inspected repository; verify relation and atomic payment/refund adapter before enabling PDF commission'
 UNION ALL SELECT 'RELEASE','runtime_and_r2','PENDING','SQL cannot verify deployed ENV, Cloudflare upload, PIN, browser navigation, or live purchase/refund concurrency'
)
SELECT category,item,status,detail FROM (
 SELECT '00_SUMMARY'::text category,'database_preflight_only'::text item,CASE WHEN count(*) FILTER(WHERE status IN ('FAIL','MISSING'))>0 THEN 'FAIL' WHEN count(*) FILTER(WHERE status='REVIEW')>0 THEN 'REVIEW' ELSE 'PASS' END status,format('PASS=%s | FAIL=%s | MISSING=%s | REVIEW=%s | runtime and PDF integration still pending',count(*) FILTER(WHERE status='PASS'),count(*) FILTER(WHERE status='FAIL'),count(*) FILTER(WHERE status='MISSING'),count(*) FILTER(WHERE status='REVIEW')) detail FROM checks
 UNION ALL SELECT * FROM checks
 UNION ALL SELECT * FROM pdf_meta
 UNION ALL SELECT * FROM evidence
) report ORDER BY category,item;
