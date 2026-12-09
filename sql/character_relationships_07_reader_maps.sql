-- Batch 02 / 7. Character profile -> public maps, 5 per page.
-- p_user_id must be supplied by authenticated reader middleware, not request body.
begin;
create or replace function public.cr_reader_maps_v1(p_user_id text,p_character_id uuid,p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare v_result jsonb; v_offset integer := (least(2000,greatest(1,coalesce(p_page,1)))-1)*5;
begin
  if p_user_id is null or btrim(p_user_id)='' then raise exception 'CR_LOGIN_REQUIRED'; end if;
  if p_character_id is null then raise exception 'CR_INVALID_PAYLOAD'; end if;
  -- Ineligible character and nonexistent character give the same response.
  if not exists(select 1 from public.author_registered_characters c
    join public.author_pages a on a.id::text=c.author_id and a.status='active'
    join public.author_character_media m on m.url=c.payload->>'profile_url' and m.character_id=c.id
      and m.author_id=c.author_id and m.kind='profile' and m.state='attached'
    where c.id=p_character_id and c.deleted_at is null and c.payload->>'visibility'='public')
  then raise exception 'CR_NOT_FOUND'; end if;
  with page as (
    select s.id,s.name,s.created_at from public.cr_reader_members_v1 m
    join public.character_relationship_structures s on s.id=m.structure_id
    where m.character_id=p_character_id order by s.created_at desc,s.id offset v_offset limit 6
  ), numbered as (
    select p.*,row_number() over(order by p.created_at desc,p.id) as rn from page p
  )
  select jsonb_build_object('ok',true,'has_more',count(*)>5,'items',coalesce(
    jsonb_agg(jsonb_build_object('id',n.id,'name',n.name,'member_count',
      (select count(*) from public.cr_reader_members_v1 vm where vm.structure_id=n.id))
      order by n.rn) filter(where n.rn<=5),'[]'::jsonb)) into v_result from numbered n;
  return v_result;
end $$;
revoke all on function public.cr_reader_maps_v1(text,uuid,integer) from public,anon,authenticated;
grant execute on function public.cr_reader_maps_v1(text,uuid,integer) to service_role;
commit;
