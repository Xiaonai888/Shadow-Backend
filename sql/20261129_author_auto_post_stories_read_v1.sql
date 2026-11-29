begin;

create or replace function public.author_auto_post_stories_v1(p_user_id uuid,p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare a uuid; result jsonb;
begin
 if p_user_id is null or p_page is null or p_page not between 1 and 100000 then return jsonb_build_object('state','invalid'); end if;
 select id into a from public.author_pages where user_id=p_user_id and status='active';
 if not found then return jsonb_build_object('state','not_found'); end if;
 with eligible as (
  select s.id,s.title,s.story_type,s.created_at from public.stories s
  where s.author_id=a and s.deleted_at is null and s.status='published'
  and s.is_adult is false and coalesce(s.admin_visibility_status,'active') in ('','active')
  and coalesce(s.ranking_visibility_status,'visible')='visible'
  and (s.is_shadow_exclusive is not true or s.exclusive_status='approved')
  and exists(select 1 from public.shadow_reader_visible_stories_v1 v where v.id=s.id)
 ), page_rows as (
  select * from eligible order by created_at desc nulls last,id desc limit 10 offset ((p_page-1)::bigint*10)
 ) select jsonb_build_object('state','ok','page',p_page,'page_size',10,'total',(select count(*) from eligible),'items',coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title,'story_type',story_type) order by created_at desc nulls last,id desc) from page_rows),'[]'::jsonb)) into result;
 return result;
end;
$$;
revoke all on function public.author_auto_post_stories_v1(uuid,integer) from public,anon,authenticated;
grant execute on function public.author_auto_post_stories_v1(uuid,integer) to service_role;
commit;
