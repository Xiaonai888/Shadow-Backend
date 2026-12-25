-- TEST ONLY: actual PostgreSQL execution grants and direct-table restrictions.
BEGIN;
DO $guard$
BEGIN
 IF current_database() <> 'shadow_protection_fixture'
    OR current_user <> 'shadow_protection_fixture_owner'
    OR to_regclass('shadow_protection_fixture_guard.marker') IS NULL
 THEN RAISE EXCEPTION 'Wrong database for fixture tests'; END IF;
END $guard$;
DO $catalog$
DECLARE f oid:=to_regprocedure('public.binance_bot_demo_protection_snapshot(uuid,text,text)');
        w oid:=to_regprocedure('public.binance_bot_record_trailing_preview(uuid,text,text,text,timestamptz,numeric,timestamptz)');
        t oid:=to_regclass('public.binance_bot_demo_trailing_preview');
        role_name text;
BEGIN
 IF f IS NULL OR w IS NULL OR t IS NULL THEN RAISE EXCEPTION 'Protection objects missing'; END IF;
 IF (SELECT provolatile='s' AND NOT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid=f) IS DISTINCT FROM true
    OR (SELECT prosecdef AND proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE oid=w) IS DISTINCT FROM true
    OR (SELECT relrowsecurity FROM pg_class WHERE oid=t) IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'Protection security attributes mismatch'; END IF;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','shadow_protection_untrusted'] LOOP
  IF has_function_privilege(role_name,f,'EXECUTE') OR has_function_privilege(role_name,w,'EXECUTE')
     OR has_table_privilege(role_name,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  THEN RAISE EXCEPTION 'Untrusted role has access'; END IF;
 END LOOP;
 IF NOT has_function_privilege('service_role',f,'EXECUTE') OR NOT has_function_privilege('service_role',w,'EXECUTE')
    OR has_table_privilege('service_role',t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 THEN RAISE EXCEPTION 'Service role grants mismatch'; END IF;
 RAISE NOTICE 'PASS function security attributes, PUBLIC inheritance and table ACLs';
END $catalog$;
-- Build one security-invoker test helper. It executes under the caller's actual
-- PostgreSQL role, not the fixture owner. Do not expose outside this fixture.
CREATE FUNCTION public.shadow_fixture_expect_denied() RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 BEGIN
  PERFORM public.binance_bot_demo_protection_snapshot(NULL,NULL,NULL);
  RAISE EXCEPTION 'Untrusted role executed snapshot';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.binance_bot_record_trailing_preview(NULL,NULL,NULL,NULL,NULL,NULL,NULL);
  RAISE EXCEPTION 'Untrusted role executed writer';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM 1 FROM public.binance_bot_demo_trailing_preview;
  RAISE EXCEPTION 'Untrusted role read trailing table';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL ROLE anon;
SELECT public.shadow_fixture_expect_denied();
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT public.shadow_fixture_expect_denied();
RESET ROLE;
SET LOCAL ROLE shadow_protection_untrusted;
SELECT public.shadow_fixture_expect_denied();
RESET ROLE;

SET LOCAL ROLE service_role;
DO $service_case$
DECLARE
 a constant uuid:='11111111-1111-4111-8111-111111111111';
 e constant text:='shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
 r jsonb; at_exec timestamptz;
BEGIN
 r:=public.binance_bot_demo_protection_snapshot(a,e,'BTCUSDT');
 IF r->>'status' IS DISTINCT FROM 'ARMED_SNAPSHOT'
    OR r->'executionAllowed' IS DISTINCT FROM 'false'::jsonb OR r->'researchOnly' IS DISTINCT FROM 'true'::jsonb
 THEN RAISE EXCEPTION 'Service role snapshot failed'; END IF;
 at_exec:=(r->>'lastExecutedAt')::timestamptz;
 r:=public.binance_bot_record_trailing_preview(a,e,'BTCUSDT','12',at_exec,105,clock_timestamp());
 IF r->>'status' IS DISTINCT FROM 'PEAK_RECORDED' OR (r->>'peak')::numeric IS DISTINCT FROM 105
    OR r->'executionAllowed' IS DISTINCT FROM 'false'::jsonb OR r->'researchOnly' IS DISTINCT FROM 'true'::jsonb
 THEN RAISE EXCEPTION 'Service role writer failed'; END IF;
 BEGIN
  PERFORM 1 FROM public.binance_bot_demo_trailing_preview;
  RAISE EXCEPTION 'Service role read trailing table directly';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  UPDATE public.binance_bot_demo_trailing_preview SET peak=999 WHERE reservation_id=e;
  RAISE EXCEPTION 'Service role updated trailing table directly';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  DELETE FROM public.binance_bot_demo_trailing_preview WHERE reservation_id=e;
  RAISE EXCEPTION 'Service role deleted trailing table directly';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS actual service role RPC access and direct read/update/delete denial';
END $service_case$;
RESET ROLE;
DO $final$
BEGIN
 IF (SELECT count(*) FROM public.binance_bot_demo_trailing_preview)<>1 OR
    (SELECT peak FROM public.binance_bot_demo_trailing_preview WHERE reservation_id='shd_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') IS DISTINCT FROM 105
 THEN RAISE EXCEPTION 'Denied access changed research row'; END IF;
 RAISE NOTICE 'PASS rejected untrusted and direct table access left preview row unchanged';
END $final$;
ROLLBACK;
