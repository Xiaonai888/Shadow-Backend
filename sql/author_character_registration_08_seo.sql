-- Apply after migrations 01-07. Public sitemap contains only IDs and character
-- modification times. Never expose payload, author IDs, image URLs or reader data.
-- Do not enable the HTTP SEO route until private media access is secured.
begin;
create or replace function public.author_character_sitemap_v1(p_shard text default null)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare
  v_limit constant integer := 10000;
  v_total bigint;
  v_shards jsonb;
  v_items jsonb;
  v_count integer;
  v_low uuid := '00000000-0000-0000-0000-000000000000';
  v_high uuid;
  v_byte integer;
begin
  -- Index: small sites use one child file; larger sites use stable UUID prefixes.
  if p_shard is null then
    with groups as (
      select left(c.id::text,2) as shard,count(*) as n
      from public.author_registered_characters c
      join public.author_pages a on a.id::text=c.author_id and a.status='active'
      where c.deleted_at is null and c.payload->>'visibility'='public'
        and exists(select 1 from public.author_character_media m
          where m.character_id=c.id and m.author_id=c.author_id and m.kind='profile'
            and m.state='attached' and m.url=c.payload->>'profile_url')
      group by left(c.id::text,2)
    )
    select coalesce(sum(n),0),coalesce(jsonb_agg(shard order by shard),'[]'::jsonb)
      into v_total,v_shards from groups;
    if v_total<=v_limit then v_shards:='["all"]'::jsonb; end if;
    return jsonb_build_object('ok',true,'shards',v_shards);
  end if;
  if p_shard <> 'all' then
    if p_shard !~ '^[0-9a-f]{2}$' then raise exception 'CHARACTER_SITEMAP_INVALID_SHARD'; end if;
    v_byte := get_byte(decode(p_shard,'hex'),0);
    v_low := (p_shard||'000000-0000-0000-0000-000000000000')::uuid;
    if v_byte<255 then
      v_high := (lpad(to_hex(v_byte+1),2,'0')||'000000-0000-0000-0000-000000000000')::uuid;
    end if;
  end if;
  -- Every request rechecks eligibility. UUID range allows use of existing public index.
  -- Never silently truncate a sitemap. Overflow signals that the shard scheme must expand.
  with eligible as (
    select c.id,c.updated_at
    from public.author_registered_characters c
    join public.author_pages a on a.id::text=c.author_id and a.status='active'
    where c.deleted_at is null and c.payload->>'visibility'='public'
      and c.id>=v_low and (v_high is null or c.id<v_high)
      and exists(select 1 from public.author_character_media m
        where m.character_id=c.id and m.author_id=c.author_id and m.kind='profile'
          and m.state='attached' and m.url=c.payload->>'profile_url')
    order by c.id limit (v_limit+1)
  )
  select count(*)::integer,coalesce(jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at) order by id),'[]'::jsonb)
    into v_count,v_items from eligible;
  if v_count>v_limit then
    return jsonb_build_object('ok',false,'code','CHARACTER_SITEMAP_OVERFLOW');
  end if;
  return jsonb_build_object('ok',true,'items',v_items);
end $$;
revoke all on function public.author_character_sitemap_v1(text) from public,anon,authenticated;
grant execute on function public.author_character_sitemap_v1(text) to service_role;
commit;
