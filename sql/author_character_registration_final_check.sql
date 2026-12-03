-- Read-only structural checks. No purchases or writes. Run after migration 04.
with required_tables(name) as (values ('author_character_quotas'),('author_registered_characters'),('author_character_media'),('author_character_slot_purchases')),
required_rpcs(signature) as (values
  ('author_character_action_v1(text,text,uuid,uuid,jsonb,text,integer,integer)'),
  ('author_character_register_media_v2(text,text,text,text,integer)'),
  ('author_character_claim_cleanup_v1(integer)'),
  ('author_character_finish_cleanup_v1(text,text,timestamp with time zone)'),
  ('author_character_purchase_slots_v1(text,uuid,integer,integer)'),
  ('admin_character_registration_overview_v1(text,integer,integer)')
), checks as (
  select 'Table exists: '||name as check_name,to_regclass('public.'||name) is not null as passed from required_tables
  union all select 'Table RLS: '||name,coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.'||name)),false) from required_tables
  union all select 'Table direct access blocked: '||name,
    coalesce(not (has_table_privilege('anon',to_regclass('public.'||name),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_table_privilege('authenticated',to_regclass('public.'||name),'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),false) from required_tables
  union all select 'RPC exists: '||signature,to_regprocedure('public.'||signature) is not null from required_rpcs
  union all select 'RPC service-role only: '||signature,coalesce(not has_function_privilege('anon',to_regprocedure('public.'||signature),'EXECUTE') and not has_function_privilege('authenticated',to_regprocedure('public.'||signature),'EXECUTE') and has_function_privilege('service_role',to_regprocedure('public.'||signature),'EXECUTE'),false) from required_rpcs
  union all select 'Admin RPC read-only volatility',coalesce((select provolatile='s' and not prosecdef from pg_proc where oid=to_regprocedure('public.admin_character_registration_overview_v1(text,integer,integer)')),false)
  union all select 'Reader Wallet diamond balance exists',exists(select 1 from information_schema.columns where table_schema='public' and table_name='user_wallets' and column_name='diamond_balance')
  union all select 'Media cleanup lease exists',exists(select 1 from information_schema.columns where table_schema='public' and table_name='author_character_media' and column_name='cleanup_after')
)
select check_name,case when passed then 'PASS' else 'MISS' end as result from checks order by check_name;
