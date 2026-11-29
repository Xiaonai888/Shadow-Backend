begin;
create or replace function public.author_auto_post_manga_pages_v1(p_group uuid,p_claim uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare g public.author_auto_post_groups%rowtype; total integer; chosen integer; media_count integer; pages jsonb;
begin
 select * into g from public.author_auto_post_groups where id=p_group and claim_id=p_claim and status='publishing' and claimed_at>clock_timestamp()-interval '25 minutes';
 if not found then return jsonb_build_object('state','stale'); end if;
 if not exists(select 1 from public.author_auto_post_system where id=true and enabled)
 or not exists(select 1 from public.author_auto_post_settings where author_id=g.author_id and updated_at=g.settings_revision)
 or not public.author_auto_post_eligible_v1(g.author_id,g.story_id,g.episode_id,g.posting_mode,g.scheduled_at)
 or not exists(select 1 from public.stories s join public.episodes e on e.story_id=s.id where s.id=g.story_id and s.author_id=g.author_id and e.id=g.episode_id and lower(s.story_type)='manga') then
  return jsonb_build_object('state','stale');
 end if;
 select count(*) into total from (select id from public.episode_pages where episode_id=g.episode_id limit 2001) p;
 if total<1 then return jsonb_build_object('state','missing'); end if;
 if total>2000 then return jsonb_build_object('state','limit'); end if;
 chosen:=floor(total::numeric*g.content_percent/100)::integer;
 if chosen=0 and not g.include_cover then return jsonb_build_object('state','empty_preview'); end if;
 with selected as materialized (select id from public.episode_pages where episode_id=g.episode_id order by sort_order,id limit chosen)
 select count(*) into media_count from (select x.id from public.episode_page_parts x join selected p on p.id=x.episode_page_id limit 2001) x;
 if media_count>2000 then return jsonb_build_object('state','limit'); end if;
 with ordered as materialized (
  select p.id,p.sort_order,p.image_url,row_number() over(order by p.sort_order,p.id) as rn from public.episode_pages p where p.episode_id=g.episode_id
 ), selected_parts as materialized (
  select x.episode_page_id,jsonb_agg(jsonb_build_object('part_index',x.part_index,'image_url',x.image_url) order by x.part_index,x.id) as parts
  from public.episode_page_parts x join ordered p on p.id=x.episode_page_id and p.rn<=chosen group by x.episode_page_id
 )
 select jsonb_agg(jsonb_build_object('sort_order',p.sort_order,'image_url',case when p.rn<=chosen then p.image_url else null end,'parts',coalesce(x.parts,'[]'::jsonb)) order by p.rn) into pages
 from ordered p left join selected_parts x on x.episode_page_id=p.id;
 return jsonb_build_object('state','ok','total',total,'selected',chosen,'pages',pages);
end;
$$;
revoke all on function public.author_auto_post_manga_pages_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.author_auto_post_manga_pages_v1(uuid,uuid) to service_role;
commit;
