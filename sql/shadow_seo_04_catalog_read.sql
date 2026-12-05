-- Matches Step 06's private adapter exactly. Read-only, maximum 500 rows,
-- seek pagination, no count(*) over the full catalog, no access to story content.
-- Full sync fails closed if the revision changes between pages; incrementals
-- keep a fixed upper revision and reject any pruned/missing interval.
-- STABLE ensures each invocation reads one MVCC statement snapshot.
begin;
create or replace function public.shadow_seo_catalog_page_v1(
  p_mode text, p_from bigint, p_through bigint, p_cursor text, p_limit integer
)
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, shadow_seo, pg_temp
as $$
declare
  v_revision bigint;
  v_floor bigint;
  v_ready boolean;
  v_through bigint;
  v_after bigint;
  v_id uuid;
  v_items jsonb;
  v_count integer;
  v_next text;
begin
  if p_mode is null or p_mode not in ('full','incremental')
     or p_from is null or p_from not between 0 and 9007199254740991
     or p_limit is null or p_limit not between 1 and 500
     or (p_through is not null and (p_through < p_from or p_through > 9007199254740991))
     or ((p_through is null) <> (p_cursor is null)) then
    raise exception 'SEO_SOURCE_INVALID_REQUEST' using errcode='22023';
  end if;
  select revision,journal_floor,ready into strict v_revision,v_floor,v_ready
    from shadow_seo.catalog_state where singleton;
  if not v_ready then raise exception 'SEO_SOURCE_NOT_READY' using errcode='55000'; end if;
  v_through := coalesce(p_through,v_revision);
  if v_through < p_from or v_through > v_revision then
    raise exception 'SEO_SOURCE_INVALID_REVISION' using errcode='22023';
  end if;

  if p_mode = 'full' then
    if v_through <> v_revision then
      raise exception 'SEO_SOURCE_SNAPSHOT_CHANGED' using errcode='40001';
    end if;
    if p_cursor is not null then
      if p_cursor !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'SEO_SOURCE_INVALID_CURSOR' using errcode='22023';
      end if;
      v_id := p_cursor::uuid;
    end if;
    with page as (
      select c.id,c.title,c.language from shadow_seo.catalog c
      where c.id >= coalesce(v_id,'00000000-0000-0000-0000-000000000000'::uuid)
        and (v_id is null or c.id <> v_id)
      order by c.id limit p_limit+1
    ), numbered as (select *,row_number() over(order by id) as rn from page)
    select count(*)::integer,
      coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'language',language,'eligible',true) order by id)
        filter(where rn<=p_limit),'[]'::jsonb),
      max(id::text) filter(where rn=p_limit)
    into v_count,v_items,v_next from numbered;
  else
    if p_from < v_floor then raise exception 'SEO_SOURCE_HISTORY_EXPIRED' using errcode='55000'; end if;
    v_after := p_from;
    if p_cursor is not null then
      if p_cursor !~ '^(0|[1-9][0-9]{0,15})$' then
        raise exception 'SEO_SOURCE_INVALID_CURSOR' using errcode='22023';
      end if;
      v_after := p_cursor::bigint;
      if v_after <= p_from or v_after >= v_through then
        raise exception 'SEO_SOURCE_INVALID_CURSOR' using errcode='22023';
      end if;
    end if;
    with page as (
      select j.revision,j.id,j.kind,j.title,j.language from shadow_seo.journal j
      where j.revision > v_after and j.revision <= v_through
      order by j.revision limit p_limit+1
    ), numbered as (select *,row_number() over(order by revision) as rn from page)
    select count(*)::integer,
      coalesce(jsonb_agg(case when kind='remove' then
        jsonb_build_object('id',id,'revision',revision,'kind',kind)
        else jsonb_build_object('id',id,'revision',revision,'kind',kind,
          'record',jsonb_build_object('id',id,'title',title,'language',language,'eligible',true)) end
        order by revision) filter(where rn<=p_limit),'[]'::jsonb),
      (max(revision) filter(where rn=p_limit))::text
    into v_count,v_items,v_next from numbered;
    -- Our journal has dense revisions; a missing event must fail, not silently
    -- certify an incomplete interval. Only the bounded page was inspected.
    if v_count <> least(v_through-v_after,(p_limit+1)::bigint) then
      raise exception 'SEO_SOURCE_HISTORY_GAP' using errcode='55000';
    end if;
    -- Also validate each returned revision, in case a gap is masked by later rows.
    if exists(select 1 from jsonb_array_elements(v_items) with ordinality as x(item,n)
      where (x.item->>'revision')::bigint <> v_after+x.n) then
      raise exception 'SEO_SOURCE_HISTORY_GAP' using errcode='55000';
    end if;
  end if;
  return jsonb_build_object('through',v_through,'items',v_items,
    'complete',v_count<=p_limit,'nextCursor',case when v_count>p_limit then v_next else null end);
end;
$$;
revoke all on function public.shadow_seo_catalog_page_v1(text,bigint,bigint,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.shadow_seo_catalog_page_v1(text,bigint,bigint,text,integer) to service_role;
commit;
