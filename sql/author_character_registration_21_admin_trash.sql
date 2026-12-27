begin;
create or replace function public.admin_character_trash_overview_v1(p_search text default '',p_page integer default 1,p_limit integer default 20)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
with params as (select lower(left(trim(coalesce(p_search,'')),100)) term, least(10000,greatest(1,coalesce(p_page,1))) page, least(50,greatest(1,coalesce(p_limit,20))) lim),
retained as (select c.id,c.author_id,c.deleted_at,c.trash_expires_at,c.trash_author_hidden_at from public.author_registered_characters c where c.deleted_at is not null and c.trash_expires_at>now()),
matches as (select r.*,a.page_name,a.page_username from retained r left join public.author_pages a on a.id::text=r.author_id cross join params p where p.term='' or strpos(lower(concat_ws(' ',a.page_name,a.page_username,r.author_id)),p.term)>0),
page_rows as (select * from matches order by deleted_at desc,id limit (select lim from params) offset (select (page-1)*lim from params)),
details as (select r.*,m.image_count,m.image_bytes from page_rows r cross join lateral (select count(*) image_count,coalesce(sum(bytes),0) image_bytes from public.author_character_media m where m.character_id=r.id and m.author_id=r.author_id and m.state='attached') m),
summary as (select count(*) trash_characters,count(*) filter(where trash_author_hidden_at is not null) author_removed from retained),
media as (select count(*) retained_images,coalesce(sum(m.bytes),0) retained_bytes from retained r join public.author_character_media m on m.character_id=r.id and m.author_id=r.author_id and m.state='attached')
select jsonb_build_object('ok',true,'summary',to_jsonb(s)||to_jsonb(m),'items',coalesce((select jsonb_agg(to_jsonb(d) order by deleted_at desc,id) from details d),'[]'::jsonb),'page',p.page,'limit',p.lim,'total',(select count(*) from matches),'has_more',(select count(*) from matches)>p.page*p.lim) from params p cross join summary s cross join media m;
$$;
revoke all on function public.admin_character_trash_overview_v1(text,integer,integer) from public,anon,authenticated;
grant execute on function public.admin_character_trash_overview_v1(text,integer,integer) to service_role;
commit;
