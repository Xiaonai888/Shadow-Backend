-- Explicit maintenance RPCs. No automatic initial scan, no scheduler, no activation.
-- Install change capture BEFORE starting an initial reconciliation in a later stage.
begin;
create or replace function public.shadow_seo_begin_reconcile_v1()
returns jsonb language plpgsql volatile security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
begin
  if not pg_try_advisory_xact_lock(179850201,8001) then return jsonb_build_object('status','busy'); end if;
  update shadow_seo.reconcile_state set phase='stories',cursor_id=null,
    started_at=clock_timestamp(),completed_at=null
    where singleton and phase in ('idle','done');
  if not found then return jsonb_build_object('status','in_progress'); end if;
  return jsonb_build_object('status','started');
end $$;

create or replace function public.shadow_seo_reconcile_page_v1(p_limit integer default 500)
returns jsonb language plpgsql volatile security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
declare
  v_state shadow_seo.reconcile_state%rowtype;
  v_ids uuid[];
  v_count integer;
  v_more boolean;
  v_write jsonb;
  v_phase text;
begin
  if p_limit is null or p_limit not between 1 and 500 then raise exception 'SEO_RECONCILE_INVALID_LIMIT' using errcode='22023'; end if;
  if not pg_try_advisory_xact_lock(179850201,8001) then return jsonb_build_object('status','busy'); end if;
  select * into strict v_state from shadow_seo.reconcile_state where singleton for update;
  if v_state.phase in ('idle','done') then return jsonb_build_object('status',v_state.phase); end if;
  if v_state.phase='stories' then
    select coalesce(array_agg(id order by id),'{}'::uuid[]) into v_ids from (
      select id from public.stories where (v_state.cursor_id is null or id>v_state.cursor_id)
      order by id limit p_limit+1
    ) x;
  else
    -- Second pass removes stale catalog IDs including physically deleted stories.
    select coalesce(array_agg(id order by id),'{}'::uuid[]) into v_ids from (
      select id from shadow_seo.catalog where (v_state.cursor_id is null or id>v_state.cursor_id)
      order by id limit p_limit+1
    ) x;
  end if;
  v_more:=cardinality(v_ids)>p_limit;
  v_ids:=v_ids[1:p_limit];
  v_count:=coalesce(cardinality(v_ids),0);
  if v_count>0 then v_write:=public.shadow_seo_refresh_ids_v1(v_ids); end if;
  v_phase:=v_state.phase;
  if v_more then
    update shadow_seo.reconcile_state set cursor_id=v_ids[v_count] where singleton;
  elsif v_state.phase='stories' then
    v_phase:='catalog';
    update shadow_seo.reconcile_state set phase=v_phase,cursor_id=null where singleton;
  else
    v_phase:='done';
    update shadow_seo.reconcile_state set phase=v_phase,cursor_id=null,completed_at=clock_timestamp() where singleton;
  end if;
  return jsonb_build_object('status',v_phase,'processed',v_count,
    'changed',coalesce((v_write->>'changed')::integer,0),
    'revision',(select revision from shadow_seo.catalog_state where singleton));
end $$;

-- Caller must supply the revision ACKNOWLEDGED by the successful atomic edge
-- publication, never a merely downloaded revision. Retain the latest 10k events
-- and prune up to 500 per call. Never silently prune an unacknowledged interval.
create or replace function public.shadow_seo_prune_journal_v1(p_ack_revision bigint,p_limit integer default 500)
returns jsonb language plpgsql volatile security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
declare
  v_revision bigint;
  v_floor bigint;
  v_through bigint;
  v_deleted integer;
  v_last bigint;
begin
  if p_ack_revision is null or p_ack_revision<0 or p_limit is null or p_limit not between 1 and 500 then
    raise exception 'SEO_PRUNE_INVALID_REQUEST' using errcode='22023';
  end if;
  if not pg_try_advisory_xact_lock(179850201,8001) then return jsonb_build_object('status','busy'); end if;
  select revision,journal_floor into strict v_revision,v_floor from shadow_seo.catalog_state where singleton for update;
  if p_ack_revision>v_revision then raise exception 'SEO_PRUNE_INVALID_ACK' using errcode='22023'; end if;
  v_through:=least(p_ack_revision,greatest(0,v_revision-10000),v_floor+p_limit);
  if v_through<=v_floor then return jsonb_build_object('status','idle','deleted',0,'floor',v_floor); end if;
  with removed as (
    delete from shadow_seo.journal where revision>v_floor and revision<=v_through returning revision
  ) select count(*)::integer,max(revision) into v_deleted,v_last from removed;
  if v_deleted<>v_through-v_floor or v_last<>v_through then
    raise exception 'SEO_PRUNE_HISTORY_GAP' using errcode='55000';
  end if;
  update shadow_seo.catalog_state set journal_floor=v_through where singleton;
  return jsonb_build_object('status','pruned','deleted',v_deleted,'floor',v_through);
end $$;
revoke all on function public.shadow_seo_begin_reconcile_v1() from public,anon,authenticated,service_role;
revoke all on function public.shadow_seo_reconcile_page_v1(integer) from public,anon,authenticated,service_role;
revoke all on function public.shadow_seo_prune_journal_v1(bigint,integer) from public,anon,authenticated,service_role;
grant execute on function public.shadow_seo_begin_reconcile_v1() to service_role;
grant execute on function public.shadow_seo_reconcile_page_v1(integer) to service_role;
grant execute on function public.shadow_seo_prune_journal_v1(bigint,integer) to service_role;
commit;
