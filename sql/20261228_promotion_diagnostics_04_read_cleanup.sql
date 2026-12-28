begin;
create or replace function public.promotion_diagnostics_cleanup_v1() returns integer language plpgsql security invoker set search_path=public,pg_temp as $$
declare removed integer;
begin
 perform 1 from public.promotion_diagnostics_control where id for update;
 delete from public.promotion_diagnostics_groups where last_seen<now()-interval '7 days';
 get diagnostics removed=row_count;
 update public.promotion_diagnostics_control set overflow=0,overflow_at=null where id and overflow_at<now()-interval '7 days';
 update public.promotion_diagnostics_control set enabled=false where id and enabled and expires_at<=now();
 return removed;
end; $$;
create or replace function public.promotion_diagnostics_read_v1(p_offset integer default 0,p_limit integer default 20) returns jsonb language sql security invoker set search_path=public,pg_temp as $$
 with active as (select * from public.promotion_diagnostics_groups where last_seen>=now()-interval '7 days'), page as (select * from active order by last_seen desc,key offset greatest(0,coalesce(p_offset,0)) limit least(100,greatest(1,coalesce(p_limit,20))))
 select jsonb_build_object('settings',public.promotion_diagnostics_settings_v1(),'total',(select count(*) from active),'groups',coalesce((select jsonb_agg(to_jsonb(page) order by last_seen desc,key) from page),'[]'::jsonb),'overflow',(select case when overflow_at>=now()-interval '7 days' then overflow else 0 end from public.promotion_diagnostics_control where id));
$$;
revoke all on function public.promotion_diagnostics_cleanup_v1(),public.promotion_diagnostics_read_v1(integer,integer) from public,anon,authenticated;
grant execute on function public.promotion_diagnostics_cleanup_v1(),public.promotion_diagnostics_read_v1(integer,integer) to service_role;
commit;
