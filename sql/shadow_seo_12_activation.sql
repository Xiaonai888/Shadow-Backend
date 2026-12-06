-- Private readiness RPC; installing this file does NOT activate the catalog.
-- The worker must explicitly request activation after reconciliation and drain.
-- The edge stays disabled until an actual successful full R2 publication.
-- A new mutation may arrive immediately after activation; queue processing and
-- edge removal delivery still need runtime wiring. Readiness is not a guarantee
-- of instant invalidation.
begin;
create or replace function public.shadow_seo_mark_ready_v1()
returns jsonb language plpgsql volatile security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
declare
  v_ready boolean;
  v_phase text;
  v_matches integer;
begin
  if not pg_try_advisory_xact_lock(179850201,8001) then
    return jsonb_build_object('status','busy');
  end if;
  select ready into strict v_ready from shadow_seo.catalog_state where singleton for update;
  select phase into strict v_phase from shadow_seo.reconcile_state where singleton for update;
  -- Verify identity, function, relation, row timing/event bits and normal enablement.
  -- tgtype: ROW=1, INSERT=4, DELETE=8, UPDATE=16, AFTER has no BEFORE bit.
  with expected(rel,trigger_name,fn,trigger_type) as (values
    ('public.stories','shadow_seo_story_insert_delete_v1','shadow_seo.capture_story_change()',13),
    ('public.stories','shadow_seo_story_update_v1','shadow_seo.capture_story_change()',17),
    ('public.episodes','shadow_seo_episode_insert_delete_v1','shadow_seo.capture_episode_change()',13),
    ('public.episodes','shadow_seo_episode_update_v1','shadow_seo.capture_episode_change()',17),
    ('public.author_pages','shadow_seo_author_insert_delete_v1','shadow_seo.capture_owner_change()',13),
    ('public.author_pages','shadow_seo_author_update_v1','shadow_seo.capture_owner_change()',17),
    ('public.users','shadow_seo_user_insert_delete_v1','shadow_seo.capture_owner_change()',13),
    ('public.users','shadow_seo_user_update_v1','shadow_seo.capture_owner_change()',17)
  ) select count(*)::integer into v_matches from expected e join pg_catalog.pg_trigger t
    on t.tgrelid=to_regclass(e.rel) and t.tgname=e.trigger_name
    and t.tgfoid=to_regprocedure(e.fn) and t.tgtype=e.trigger_type
    and not t.tgisinternal and t.tgenabled in ('O','A');
  if v_matches<>8 then return jsonb_build_object('status','capture_missing'); end if;
  if v_phase<>'done' then return jsonb_build_object('status','reconcile_required'); end if;
  if exists(select 1 from shadow_seo.dirty_queue) then
    return jsonb_build_object('status','drain_required');
  end if;
  if v_ready then return jsonb_build_object('status','already_ready'); end if;
  update shadow_seo.catalog_state set ready=true where singleton;
  return jsonb_build_object('status','ready');
end $$;
revoke all on function public.shadow_seo_mark_ready_v1() from public,anon,authenticated,service_role;
grant execute on function public.shadow_seo_mark_ready_v1() to service_role;
commit;
