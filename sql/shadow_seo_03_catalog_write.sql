-- Private batch writer. Caller supplies only IDs; eligibility is rechecked in SQL.
-- No public HTTP route; no triggers in this stage. A later durable dirty queue
-- must cover all eligibility mutations and bounded initial reconciliation.
-- The singleton row serializes writers and allocates commit-ordered revisions.
-- All changes roll back together on error; unchanged rows emit no journal event.
begin;
create or replace function public.shadow_seo_refresh_ids_v1(p_ids uuid[])
returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, shadow_seo, pg_temp
as $$
declare
  v_base bigint;
  v_changed integer;
begin
  if p_ids is null or cardinality(p_ids) not between 1 and 500
     or array_position(p_ids,null::uuid) is not null then
    raise exception 'SEO_SOURCE_INVALID_BATCH' using errcode='22023';
  end if;
  select revision into strict v_base from shadow_seo.catalog_state
    where singleton for update;

  with ids as materialized (select distinct unnest(p_ids) as id),
  projected as materialized (
    select e.id,e.title,e.language from shadow_seo.eligible_story e join ids i using (id)
  ),
  changed as materialized (
    select i.id,p.title,p.language,
      case when p.id is null then 'remove' else 'upsert' end as kind
    from ids i
    left join projected p using (id)
    left join shadow_seo.catalog c using (id)
    where (p.id is null and c.id is not null)
       or (p.id is not null and (c.id is null or (p.title,p.language) is distinct from (c.title,c.language)))
  )
  insert into shadow_seo.journal(revision,id,kind,title,language)
    select v_base + row_number() over(order by id),id,kind,title,language from changed;
  get diagnostics v_changed = row_count;

  if v_changed > 0 then
    -- Reuse the exact journal projection, not a second live-source read.
    insert into shadow_seo.catalog(id,title,language)
      select id,title,language from shadow_seo.journal
      where revision > v_base and revision <= v_base+v_changed and kind='upsert'
      on conflict(id) do update set title=excluded.title,language=excluded.language;
    delete from shadow_seo.catalog c using shadow_seo.journal j
      where j.revision > v_base and j.revision <= v_base+v_changed
      and j.kind='remove' and c.id=j.id;
    update shadow_seo.catalog_state set revision=v_base+v_changed where singleton;
  end if;
  return jsonb_build_object('changed',v_changed,'revision',v_base+v_changed);
end;
$$;
revoke all on function public.shadow_seo_refresh_ids_v1(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.shadow_seo_refresh_ids_v1(uuid[]) to service_role;
commit;
