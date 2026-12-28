-- Read-only deployment verification; does not grant execution or mutate orders.
WITH objects AS (
 SELECT to_regclass('public.binance_bot_demo_dispatch_claim') AS claims,
 to_regprocedure('public.binance_bot_authorize_demo_limit_dispatch(uuid,text,text,numeric,numeric,numeric,numeric,numeric)') AS auth
)
SELECT claims IS NOT NULL AS claim_table_exists,
 auth IS NOT NULL AS authorization_exists,
 coalesce(NOT has_function_privilege('service_role',auth,'EXECUTE'),false) AS authorization_disabled,
 coalesce(NOT has_function_privilege('anon',auth,'EXECUTE'),false) AS anon_denied,
 coalesce(NOT has_function_privilege('authenticated',auth,'EXECUTE'),false) AS authenticated_denied,
 coalesce(NOT has_table_privilege('service_role',claims,'DELETE'),false) AS claim_delete_denied,
 coalesce((SELECT relrowsecurity FROM pg_class WHERE oid=claims),false) AS claim_rls,
 EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] WHERE c.conrelid=claims AND c.contype='p' AND cardinality(c.conkey)=1 AND a.attname='order_id') AS durable_unique_order
FROM objects;
