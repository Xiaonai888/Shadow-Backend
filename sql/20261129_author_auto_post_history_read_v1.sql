begin;

create or replace function public.author_auto_post_history_v1(p_user_id uuid,p_page integer default 1,p_filter text default 'all')
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare a uuid; result jsonb;
begin
 if p_user_id is null or p_page is null or p_page not between 1 and 100000 or p_filter is null or p_filter not in ('all','queued','publishing','published','partial','failed','cancelled','needs_review') then return jsonb_build_object('state','invalid'); end if;
 select id into a from public.author_pages where user_id=p_user_id and status='active';
 if not found then return jsonb_build_object('state','not_found'); end if;
 with eligible as (
  select g.id,g.story_id,g.episode_id,g.content_percent,g.status,g.credit_source,g.credit_state,g.scheduled_at,g.created_at,g.finished_at
  from public.author_auto_post_groups g where g.author_id=a and (p_filter='all' or g.status=p_filter)
 ), page_rows as materialized (
  select * from eligible order by created_at desc,id desc limit 10 offset ((p_page-1)::bigint*10)
 ), items as (
  select g.*,s.title as story_title,s.cover_url,e.title as episode_title,
   coalesce((select jsonb_agg(jsonb_build_object('connection_id',d.connection_id,'platform',d.platform,'display_name',c.display_name,'status',d.status,'attempts',d.attempts,'external_post_id',d.external_post_id,'error_code',d.error_code) order by d.platform,d.connection_id)
   from public.author_auto_post_deliveries d left join public.social_media_connections c on c.id=d.connection_id and c.owner_type='author' and c.owner_id=a::text where d.group_id=g.id and d.author_id=a),'[]'::jsonb) as deliveries
  from page_rows g left join public.stories s on s.id=g.story_id and s.author_id=a left join public.episodes e on e.id=g.episode_id and e.story_id=s.id
 ) select jsonb_build_object('state','ok','page',p_page,'page_size',10,'total',(select count(*) from eligible),'items',coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at desc,i.id desc) from items i),'[]'::jsonb)) into result;
 return result;
end;
$$;
revoke all on function public.author_auto_post_history_v1(uuid,integer,text) from public,anon,authenticated;
grant execute on function public.author_auto_post_history_v1(uuid,integer,text) to service_role;
commit;
