-- Private bounded worker RPC. No cron/HTTP route. Calls the Stage 07 writer.
-- Same transaction lock is used by reconciliation and journal maintenance.
begin;
create or replace function public.shadow_seo_drain_queue_v1(p_limit integer default 500)
returns jsonb language plpgsql volatile security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
declare
  v_job shadow_seo.dirty_queue%rowtype;
  v_ids uuid[];
  v_last uuid;
  v_count integer;
  v_write jsonb;
  v_more boolean;
begin
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'SEO_DIRTY_INVALID_LIMIT' using errcode='22023';
  end if;
  if not pg_try_advisory_xact_lock(179850201, 8001) then
    return jsonb_build_object('status','busy');
  end if;
  select * into v_job from shadow_seo.dirty_queue
    order by urgent desc,queued_at,kind,id limit 1 for update;
  if not found then return jsonb_build_object('status','idle'); end if;
  if v_job.kind='story' then
    -- Lock the queue entries before rechecking the live eligibility. A racing
    -- mutation waits and can re-enqueue after the transaction commits.
    select array_agg(q.id order by q.id) into v_ids from (
      select id from shadow_seo.dirty_queue where kind='story' and urgent=v_job.urgent
      order by queued_at,id limit p_limit for update
    ) q;
    v_write:=public.shadow_seo_refresh_ids_v1(v_ids);
    delete from shadow_seo.dirty_queue where kind='story' and id=any(v_ids);
    v_count:=cardinality(v_ids);
  else
    -- Existing story owner indexes are reused. Fetch only a bounded ID page;
    -- no episode body, description, cover or full owner record is copied.
    if v_job.kind='author' then
      select coalesce(array_agg(id order by id),'{}'::uuid[]) into v_ids from (
        select s.id from public.stories s where s.author_id=v_job.id
          and (v_job.cursor_id is null or s.id>v_job.cursor_id)
        order by s.id limit p_limit+1
      ) x;
    else
      select coalesce(array_agg(id order by id),'{}'::uuid[]) into v_ids from (
        select id from (
          (select s.id from public.stories s where s.user_id=v_job.id
            and (v_job.cursor_id is null or s.id>v_job.cursor_id) order by s.id limit p_limit+1)
          union
          (select s.id from public.stories s join public.author_pages a on a.id=s.author_id
            where a.user_id=v_job.id and (v_job.cursor_id is null or s.id>v_job.cursor_id)
            order by s.id limit p_limit+1)
        ) candidates order by id limit p_limit+1
      ) x;
    end if;
    v_more:=cardinality(v_ids)>p_limit;
    v_ids:=v_ids[1:p_limit];
    v_count:=coalesce(cardinality(v_ids),0);
    if v_count>0 then v_write:=public.shadow_seo_refresh_ids_v1(v_ids); end if;
    if v_more then
      v_last:=v_ids[v_count];
      update shadow_seo.dirty_queue set cursor_id=v_last where kind=v_job.kind and id=v_job.id;
    else
      delete from shadow_seo.dirty_queue where kind=v_job.kind and id=v_job.id;
    end if;
  end if;
  return jsonb_build_object('status','processed','kind',v_job.kind,'processed',v_count,
    'changed',coalesce((v_write->>'changed')::integer,0),
    'revision',(select revision from shadow_seo.catalog_state where singleton),
    'pending',exists(select 1 from shadow_seo.dirty_queue));
end $$;
revoke all on function public.shadow_seo_drain_queue_v1(integer) from public,anon,authenticated,service_role;
grant execute on function public.shadow_seo_drain_queue_v1(integer) to service_role;
commit;
