-- Run only after Batch 02 is installed and Batch 03 reader/publisher code is deployed.
-- No full scan or extra schedule. Public cover candidates are filtered again by the edge.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$
begin
 if not exists(select 1 from information_schema.columns where table_schema='shadow_seo' and table_name='catalog' and column_name='preview')
 or not exists(select 1 from information_schema.columns where table_schema='shadow_seo' and table_name='journal' and column_name='preview')
 or not exists(select 1 from information_schema.columns where table_schema='public' and table_name='stories' and column_name='cover_url')
 or to_regprocedure('shadow_seo.preview_text(text,integer)') is null
 or not exists(select 1 from pg_trigger where tgrelid='public.stories'::regclass and tgname='shadow_seo_story_update_v1' and tgenabled in ('O','A')) then
  raise exception 'SEO_COVER_PREREQUISITES_MISSING';
 end if;
end $$;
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
        'summary',shadow_seo.preview_text(s.description::text,200),
        'cover',case when char_length(s.cover_url::text)<=600 and s.cover_url::text ~ '^https://[a-z0-9.-]+/story-covers/[A-Za-z0-9_-]{1,128}/[A-Za-z0-9_-]{1,200}[.](webp|png|jpg|jpeg)$' then s.cover_url::text else null end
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

create or replace function shadow_seo.capture_story_change()
returns trigger language plpgsql security definer set search_path=pg_catalog,shadow_seo,pg_temp as $$
begin
  if tg_op='DELETE' then perform shadow_seo.enqueue_dirty('story',old.id,true);
  elsif tg_op='INSERT' then
    if new.status='published' and new.deleted_at is null then perform shadow_seo.enqueue_dirty('story',new.id,false); end if;
  else
    if new.id is distinct from old.id then
      perform shadow_seo.enqueue_dirty('story',old.id,true); perform shadow_seo.enqueue_dirty('story',new.id,true);
    elsif (new.title,new.story_language,new.status,new.deleted_at,new.admin_visibility_status,new.ranking_visibility_status,new.is_adult,new.is_shadow_exclusive,new.exclusive_status,new.author_id,new.user_id,new.story_type,new.main_genre,new.description,new.cover_url)
      is distinct from (old.title,old.story_language,old.status,old.deleted_at,old.admin_visibility_status,old.ranking_visibility_status,old.is_adult,old.is_shadow_exclusive,old.exclusive_status,old.author_id,old.user_id,old.story_type,old.main_genre,old.description,old.cover_url) then
      perform shadow_seo.enqueue_dirty('story',new.id,
        (new.status,new.deleted_at,new.admin_visibility_status,new.ranking_visibility_status,new.is_adult,new.is_shadow_exclusive,new.exclusive_status,new.author_id,new.user_id,new.description,new.cover_url)
        is distinct from (old.status,old.deleted_at,old.admin_visibility_status,old.ranking_visibility_status,old.is_adult,old.is_shadow_exclusive,old.exclusive_status,old.author_id,old.user_id,old.description,old.cover_url));
    end if;
  end if;
  return null;
end $$;
revoke all on function shadow_seo.capture_story_change() from public,anon,authenticated,service_role;

drop trigger shadow_seo_story_update_v1 on public.stories;
create trigger shadow_seo_story_update_v1 after update of id,title,story_language,status,deleted_at,admin_visibility_status,ranking_visibility_status,is_adult,is_shadow_exclusive,exclusive_status,author_id,user_id,story_type,main_genre,description,cover_url on public.stories for each row execute function shadow_seo.capture_story_change();
commit;
