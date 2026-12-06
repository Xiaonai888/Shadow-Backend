-- Discovery only: identify possible canonical episode refund writers.
-- A keyword match is not proof of a refund writer. Inspect each candidate
-- before integrating. No function body or customer information is returned.
WITH candidates AS (
  SELECT p.oid, n.nspname, p.proname, p.prosrc,
         pg_get_function_identity_arguments(p.oid) AS args
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.prokind IN ('f','p')
    AND p.proname NOT LIKE 'shadow_referral_%'
    AND p.prosrc ~* '(episode_unlocks|episode_unlock_transactions|story_reading_income_transactions|author_earnings)'
    AND p.prosrc ~* '(refund|chargeback|reversal|void)'
), findings AS (
  SELECT 'FUNCTION_CANDIDATE' AS section,
         format('%I.%I(%s)',nspname,proname,args) AS object_name,
         CASE WHEN prosrc ~* '(update|insert|delete|merge)' THEN 'POSSIBLE_WRITER_REVIEW' ELSE 'READ_OR_OTHER_REVIEW' END AS status
  FROM candidates
  UNION ALL
  SELECT 'SOURCE_TRIGGER',format('%I.%I / %I',n.nspname,c.relname,t.tgname),
         CASE WHEN t.tgenabled='D' THEN 'DISABLED' ELSE 'REVIEW' END
  FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND NOT t.tgisinternal
    AND c.relname IN ('episode_unlocks','episode_unlock_transactions','story_reading_income_transactions','author_earnings')
  UNION ALL
  SELECT 'INTERNAL_REFUND_PRIMITIVE','shadow_referral_reverse_with_recovery_v1(text,text,numeric)',
    CASE WHEN to_regprocedure('public.shadow_referral_reverse_with_recovery_v1(text,text,numeric)') IS NULL THEN 'FAIL' ELSE 'EXISTS' END
  UNION ALL
  SELECT 'CANONICAL_REFUND_SOURCE','Backend / DB transaction owning refund and author/platform reconciliation',
    'MANUAL_REQUIRED'
)
SELECT * FROM findings ORDER BY section,object_name;
