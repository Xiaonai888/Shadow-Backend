-- Read-only verification after applying the v12 migration.
select 'snapshot_table' as check_name, to_regclass('public.shared_promotion_update_snapshots') is not null as ok
union all select 'write_rpc', to_regprocedure('public.shared_promotion_snapshot_write_v12(uuid,integer,jsonb)') is not null
union all select 'read_rpc', to_regprocedure('public.shared_promotion_snapshot_read_v12(uuid)') is not null
union all select 'rls_enabled', exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='shared_promotion_update_snapshots' and c.relrowsecurity)
union all select 'service_role_rpc_access', coalesce(has_function_privilege('service_role',to_regprocedure('public.shared_promotion_snapshot_write_v12(uuid,integer,jsonb)'),'EXECUTE') and has_function_privilege('service_role',to_regprocedure('public.shared_promotion_snapshot_read_v12(uuid)'),'EXECUTE'),false)
union all select 'anon_rpc_denied', coalesce(not has_function_privilege('anon',to_regprocedure('public.shared_promotion_snapshot_write_v12(uuid,integer,jsonb)'),'EXECUTE') and not has_function_privilege('anon',to_regprocedure('public.shared_promotion_snapshot_read_v12(uuid)'),'EXECUTE'),false)
union all select 'authenticated_rpc_denied', coalesce(not has_function_privilege('authenticated',to_regprocedure('public.shared_promotion_snapshot_write_v12(uuid,integer,jsonb)'),'EXECUTE') and not has_function_privilege('authenticated',to_regprocedure('public.shared_promotion_snapshot_read_v12(uuid)'),'EXECUTE'),false);
