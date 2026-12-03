-- Read-only verification. Execute after installing the migrations; no test purchase is made.
with checks as (
 select 'Reader Wallet: user_wallets.user_id' as check_name, exists(select 1 from information_schema.columns where table_schema='public' and table_name='user_wallets' and column_name='user_id') as passed
 union all select 'Reader Wallet: diamond_balance',exists(select 1 from information_schema.columns where table_schema='public' and table_name='user_wallets' and column_name='diamond_balance')
 union all select 'Reader Wallet: updated_at',exists(select 1 from information_schema.columns where table_schema='public' and table_name='user_wallets' and column_name='updated_at')
 union all select 'Wallet user_id and author user_id types match',exists(select 1 from information_schema.columns w join information_schema.columns a on a.table_schema='public' and a.table_name='author_pages' and a.column_name='user_id' and a.udt_name=w.udt_name and a.udt_schema=w.udt_schema where w.table_schema='public' and w.table_name='user_wallets' and w.column_name='user_id')
 union all select 'Wallet user_id uniqueness',exists(select 1 from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=i.indkey[0] where i.indrelid=to_regclass('public.user_wallets') and i.indisunique and i.indisvalid and i.indpred is null and i.indnkeyatts=1 and a.attname='user_id')
 union all select 'Purchase ledger exists',to_regclass('public.author_character_slot_purchases') is not null
 union all select 'Purchase ledger RLS',coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.author_character_slot_purchases')),false)
 union all select 'Atomic purchase RPC exists',to_regprocedure('public.author_character_purchase_slots_v1(text,uuid,integer,integer)') is not null
 union all select 'Anonymous RPC denied',coalesce(not has_function_privilege('anon',to_regprocedure('public.author_character_purchase_slots_v1(text,uuid,integer,integer)'),'EXECUTE'),false)
 union all select 'Authenticated direct RPC denied',coalesce(not has_function_privilege('authenticated',to_regprocedure('public.author_character_purchase_slots_v1(text,uuid,integer,integer)'),'EXECUTE'),false)
 union all select 'Service role RPC allowed',coalesce(has_function_privilege('service_role',to_regprocedure('public.author_character_purchase_slots_v1(text,uuid,integer,integer)'),'EXECUTE'),false)
 union all select 'Media v2 register RPC',to_regprocedure('public.author_character_register_media_v2(text,text,text,text,integer)') is not null
 union all select 'Media cleanup claim RPC',to_regprocedure('public.author_character_claim_cleanup_v1(integer)') is not null
 union all select 'Media cleanup finish RPC',to_regprocedure('public.author_character_finish_cleanup_v1(text,text,timestamp with time zone)') is not null
 union all select 'Media cleanup lease column',exists(select 1 from information_schema.columns where table_schema='public' and table_name='author_character_media' and column_name='cleanup_after' and data_type='timestamp with time zone')
 union all select 'Media RPC permissions',coalesce((select bool_and(not has_function_privilege('anon',p,'EXECUTE') and not has_function_privilege('authenticated',p,'EXECUTE') and has_function_privilege('service_role',p,'EXECUTE')) from unnest(array[to_regprocedure('public.author_character_register_media_v2(text,text,text,text,integer)'),to_regprocedure('public.author_character_claim_cleanup_v1(integer)'),to_regprocedure('public.author_character_finish_cleanup_v1(text,text,timestamp with time zone)')]) as t(p) having count(p)=3),false)
)
select check_name,case when passed then 'PASS' else 'MISS' end as result from checks order by check_name;
