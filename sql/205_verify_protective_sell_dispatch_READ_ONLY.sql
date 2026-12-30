SELECT p.oid::regprocedure AS signature, NOT p.prosecdef AS invoker_only,
 NOT has_function_privilege('service_role',p.oid,'EXECUTE') AS service_closed,
 NOT has_function_privilege('anon',p.oid,'EXECUTE') AS anon_closed,
 NOT has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_closed
FROM pg_proc p WHERE p.oid=to_regprocedure('public.binance_bot_authorize_protective_sell_dispatch(uuid,text,text,text,numeric,text,numeric,timestamptz)');
