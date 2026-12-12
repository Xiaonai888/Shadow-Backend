-- Atomic additive migration; requires the deployed title-only SEO schema and Batch 01 code.
-- No activation, full backfill, new table, new job or public data grant.
-- Existing bounded reconciliation will populate preview fields on its normal cadence.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
do $$
begin
  if to_regclass('shadow_seo.eligible_story') is null
     or to_regprocedure('public.shadow_seo_refresh_ids_v1(uuid[])') is null
     or to_regprocedure('public.shadow_seo_catalog_page_v1(text,bigint,bigint,text,integer)') is null
     or to_regprocedure('shadow_seo.enqueue_dirty(text,uuid,boolean)') is null
     or not exists(select 1 from pg_trigger where tgrelid='public.stories'::regclass and tgname='shadow_seo_story_update_v1' and tgenabled in ('O','A'))
     or not exists(select 1 from pg_trigger where tgrelid='public.author_pages'::regclass and tgname='shadow_seo_author_update_v1' and tgenabled in ('O','A')) then
    raise exception 'SEO_PREVIEW_PREREQUISITES_MISSING';
  end if;
  if exists(select 1 from (values ('stories','story_type'),('stories','main_genre'),('stories','description'),('author_pages','page_name')) as r(t,c)
    where not exists(select 1 from information_schema.columns x where x.table_schema='public' and x.table_name=r.t and x.column_name=r.c)) then
    raise exception 'SEO_PREVIEW_SOURCE_COLUMNS_MISSING';
  end if;
end $$;

alter table shadow_seo.catalog add column if not exists preview jsonb;
alter table shadow_seo.journal add column if not exists preview jsonb;

-- The source is an allowlist, not a copy of a story/author record. No cover or private media.
create or replace function shadow_seo.preview_text(p_value text,p_max integer)
returns text language sql immutable strict set search_path=pg_catalog,pg_temp as $$
  select case when v ~ U&'[\0001-\001F\007F-\009F\202A-\202E\2066-\2069]' then null
              else nullif(btrim(left(v,p_max), U&'\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'),'') end
  from (select btrim(regexp_replace(p_value,'[[:space:]]+',' ','g'), U&'\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') as v) q;
$$;
revoke all on function shadow_seo.preview_text(text,integer) from public,anon,authenticated,service_role;

create or replace function public.shadow_seo_refresh_ids_v1(p_ids uuid[])
returns jsonb language plpgsql volatile security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
declare v_base bigint; v_changed integer;
begin
  if p_ids is null or cardinality(p_ids) not between 1 and 500 or array_position(p_ids,null::uuid) is not null then
    raise exception 'SEO_SOURCE_INVALID_BATCH' using errcode='22023';
  end if;
  select revision into strict v_base from shadow_seo.catalog_state where singleton for update;
  with ids as materialized (select distinct unnest(p_ids) as id),
  projected as materialized (
    select e.id,e.title,e.language,
      nullif(jsonb_strip_nulls(jsonb_build_object(
        'author',shadow_seo.preview_text(a.page_name::text,100),
        'type',case lower(btrim(s.story_type::text)) when 'novel' then 'novel' when 'manga' then 'manga' when 'chat_story' then 'chat_story' else null end,
        'genre',shadow_seo.preview_text(s.main_genre::text,100),
        'summary',shadow_seo.preview_text(s.description::text,200)
      )), '{}'::jsonb) as preview
    from shadow_seo.eligible_story e join ids i using(id)
    join public.stories s on s.id=e.id
    left join public.author_pages a on a.id=s.author_id
  ), changed as materialized (
    select i.id,p.title,p.language,p.preview,case when p.id is null then 'remove' else 'upsert' end as kind
    from ids i left join projected p using(id) left join shadow_seo.catalog c using(id)
    where (p.id is null and c.id is not null)
       or (p.id is not null and (c.id is null or (p.title,p.language,p.preview) is distinct from (c.title,c.language,c.preview)))
  )
  insert into shadow_seo.journal(revision,id,kind,title,language,preview)
    select v_base+row_number() over(order by id),id,kind,title,language,preview from changed;
  get diagnostics v_changed = row_count;
  if v_changed>0 then
    insert into shadow_seo.catalog(id,title,language,preview)
      select id,title,language,preview from shadow_seo.journal
      where revision>v_base and revision<=v_base+v_changed and kind='upsert'
      on conflict(id) do update set title=excluded.title,language=excluded.language,preview=excluded.preview;
    delete from shadow_seo.catalog c using shadow_seo.journal j
      where j.revision>v_base and j.revision<=v_base+v_changed and j.kind='remove' and c.id=j.id;
    update shadow_seo.catalog_state set revision=v_base+v_changed where singleton;
  end if;
  return jsonb_build_object('changed',v_changed,'revision',v_base+v_changed);
end $$;
revoke all on function public.shadow_seo_refresh_ids_v1(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.shadow_seo_refresh_ids_v1(uuid[]) to service_role;

-- Preserve the original cursor/revision checks and return shape; omit null preview for old rows.
create or replace function public.shadow_seo_catalog_page_v1(p_mode text,p_from bigint,p_through bigint,p_cursor text,p_limit integer)
returns jsonb language plpgsql stable security definer
set search_path=pg_catalog,shadow_seo,pg_temp as $$
declare v_revision bigint; v_floor bigint; v_ready boolean; v_through bigint; v_after bigint; v_id uuid; v_items jsonb; v_count integer; v_next text;
begin
  if p_mode is null or p_mode not in ('full','incremental') or p_from is null or p_from not between 0 and 9007199254740991
    or p_limit is null or p_limit not between 1 and 500 or (p_through is not null and (p_through<p_from or p_through>9007199254740991))
    or ((p_through is null)<>(p_cursor is null)) then raise exception 'SEO_SOURCE_INVALID_REQUEST' using errcode='22023'; end if;
  select revision,journal_floor,ready into strict v_revision,v_floor,v_ready from shadow_seo.catalog_state where singleton;
  if not v_ready then raise exception 'SEO_SOURCE_NOT_READY' using errcode='55000'; end if;
  v_through:=coalesce(p_through,v_revision);
  if v_through<p_from or v_through>v_revision then raise exception 'SEO_SOURCE_INVALID_REVISION' using errcode='22023'; end if;
  if p_mode='full' then
    if v_through<>v_revision then raise exception 'SEO_SOURCE_SNAPSHOT_CHANGED' using errcode='40001'; end if;
    if p_cursor is not null then
      if p_cursor !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'SEO_SOURCE_INVALID_CURSOR' using errcode='22023'; end if;
      v_id:=p_cursor::uuid;
    end if;
    with page as (select c.id,c.title,c.language,c.preview from shadow_seo.catalog c
      where c.id>=coalesce(v_id,'00000000-0000-0000-0000-000000000000'::uuid) and (v_id is null or c.id<>v_id)
      order by c.id limit p_limit+1), numbered as (select *,row_number() over(order by id) as rn from page)
    select count(*)::integer,coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',id,'title',title,'language',language,'eligible',true,'preview',preview)) order by id) filter(where rn<=p_limit),'[]'::jsonb),max(id::text) filter(where rn=p_limit)
      into v_count,v_items,v_next from numbered;
  else
    if p_from<v_floor then raise exception 'SEO_SOURCE_HISTORY_EXPIRED' using errcode='55000'; end if;
    v_after:=p_from;
    if p_cursor is not null then
      if p_cursor !~ '^(0|[1-9][0-9]{0,15})$' then raise exception 'SEO_SOURCE_INVALID_CURSOR' using errcode='22023'; end if;
      v_after:=p_cursor::bigint;
      if v_after<=p_from or v_after>=v_through then raise exception 'SEO_SOURCE_INVALID_CURSOR' using errcode='22023'; end if;
    end if;
    with page as (select j.revision,j.id,j.kind,j.title,j.language,j.preview from shadow_seo.journal j where j.revision>v_after and j.revision<=v_through order by j.revision limit p_limit+1),
    numbered as (select *,row_number() over(order by revision) as rn from page)
    select count(*)::integer,coalesce(jsonb_agg(case when kind='remove' then jsonb_build_object('id',id,'revision',revision,'kind',kind)
      else jsonb_build_object('id',id,'revision',revision,'kind',kind,'record',jsonb_strip_nulls(jsonb_build_object('id',id,'title',title,'language',language,'eligible',true,'preview',preview))) end order by revision) filter(where rn<=p_limit),'[]'::jsonb),
      (max(revision) filter(where rn=p_limit))::text into v_count,v_items,v_next from numbered;
    if v_count<>least(v_through-v_after,(p_limit+1)::bigint) then raise exception 'SEO_SOURCE_HISTORY_GAP' using errcode='55000'; end if;
    if exists(select 1 from jsonb_array_elements(v_items) with ordinality as x(item,n) where (x.item->>'revision')::bigint<>v_after+x.n) then raise exception 'SEO_SOURCE_HISTORY_GAP' using errcode='55000'; end if;
  end if;
  return jsonb_build_object('through',v_through,'items',v_items,'complete',v_count<=p_limit,'nextCursor',case when v_count>p_limit then v_next else null end);
end $$;
revoke all on function public.shadow_seo_catalog_page_v1(text,bigint,bigint,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.shadow_seo_catalog_page_v1(text,bigint,bigint,text,integer) to service_role;

-- Replace only the existing SEO triggers. Routine views/likes/comments are not captured.
create or replace function shadow_seo.capture_story_change()
returns trigger language plpgsql security definer set search_path=pg_catalog,shadow_seo,pg_temp as $$
begin
  if tg_op='DELETE' then perform shadow_seo.enqueue_dirty('story',old.id,true);
  elsif tg_op='INSERT' then
    if new.status='published' and new.deleted_at is null then perform shadow_seo.enqueue_dirty('story',new.id,false); end if;
  else
    if new.id is distinct from old.id then
      perform shadow_seo.enqueue_dirty('story',old.id,true); perform shadow_seo.enqueue_dirty('story',new.id,true);
    elsif (new.title,new.story_language,new.status,new.deleted_at,new.admin_visibility_status,new.ranking_visibility_status,new.is_adult,new.is_shadow_exclusive,new.exclusive_status,new.author_id,new.user_id,new.story_type,new.main_genre,new.description)
      is distinct from (old.title,old.story_language,old.status,old.deleted_at,old.admin_visibility_status,old.ranking_visibility_status,old.is_adult,old.is_shadow_exclusive,old.exclusive_status,old.author_id,old.user_id,old.story_type,old.main_genre,old.description) then
      perform shadow_seo.enqueue_dirty('story',new.id,
        (new.status,new.deleted_at,new.admin_visibility_status,new.ranking_visibility_status,new.is_adult,new.is_shadow_exclusive,new.exclusive_status,new.author_id,new.user_id,new.description)
        is distinct from (old.status,old.deleted_at,old.admin_visibility_status,old.ranking_visibility_status,old.is_adult,old.is_shadow_exclusive,old.exclusive_status,old.author_id,old.user_id,old.description));
    end if;
  end if;
  return null;
end $$;
revoke all on function shadow_seo.capture_story_change() from public,anon,authenticated,service_role;

create or replace function shadow_seo.capture_owner_change()
returns trigger language plpgsql security definer set search_path=pg_catalog,shadow_seo,pg_temp as $$
declare v_kind text;
begin
  if tg_table_schema<>'public' then raise exception 'SEO_INVALID_TRIGGER'; end if;
  if tg_table_name='author_pages' then
    v_kind:='author';
    if tg_op='UPDATE' then
      if (new.id,new.status,new.admin_status,new.user_id,new.page_name) is not distinct from (old.id,old.status,old.admin_status,old.user_id,old.page_name) then return null; end if;
    end if;
  elsif tg_table_name='users' then
    v_kind:='user';
    if tg_op='UPDATE' then
      if (new.id,new.is_active) is not distinct from (old.id,old.is_active) then return null; end if;
    end if;
  else raise exception 'SEO_INVALID_TRIGGER'; end if;
  if tg_op<>'INSERT' then perform shadow_seo.enqueue_dirty(v_kind,old.id,true); end if;
  if tg_op<>'DELETE' then
    if tg_op='INSERT' then perform shadow_seo.enqueue_dirty(v_kind,new.id,true);
    elsif new.id is distinct from old.id then perform shadow_seo.enqueue_dirty(v_kind,new.id,true); end if;
  end if;
  return null;
end $$;
revoke all on function shadow_seo.capture_owner_change() from public,anon,authenticated,service_role;

drop trigger shadow_seo_story_update_v1 on public.stories;
create trigger shadow_seo_story_update_v1 after update of id,title,story_language,status,deleted_at,admin_visibility_status,ranking_visibility_status,is_adult,is_shadow_exclusive,exclusive_status,author_id,user_id,story_type,main_genre,description on public.stories for each row execute function shadow_seo.capture_story_change();
drop trigger shadow_seo_author_update_v1 on public.author_pages;
create trigger shadow_seo_author_update_v1 after update of id,status,admin_status,user_id,page_name on public.author_pages for each row execute function shadow_seo.capture_owner_change();
commit;
