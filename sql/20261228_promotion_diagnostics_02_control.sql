begin;
create or replace function public.promotion_diagnostics_settings_v1() returns jsonb language sql security invoker set search_path=public,pg_temp as $$
 select jsonb_build_object('enabled',enabled and coalesce(expires_at>now(),false),'expiresAt',expires_at) from public.promotion_diagnostics_control where id;
$$;
create or replace function public.promotion_diagnostics_set_v1(p_enabled boolean) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 if p_enabled is null then raise exception 'enabled required'; end if;
 update public.promotion_diagnostics_control set enabled=p_enabled,expires_at=case when p_enabled then now()+interval '24 hours' else null end where id;
 return public.promotion_diagnostics_settings_v1();
end; $$;
revoke all on function public.promotion_diagnostics_settings_v1(),public.promotion_diagnostics_set_v1(boolean) from public,anon,authenticated;
grant execute on function public.promotion_diagnostics_settings_v1(),public.promotion_diagnostics_set_v1(boolean) to service_role;
commit;
