-- Service-role-only public projections. Never return raw payload or private_notes.
-- NOTE: current R2 public URLs are not access-controlled. Private media is a separate launch blocker.
begin;
create index if not exists author_character_public_idx on public.author_registered_characters(id) where deleted_at is null and payload->>'visibility'='public';
-- Cache only ordered IDs and ranking metrics, NOT profile/biography/link data.
create or replace function public.author_character_top10_v1()
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
with counts as (
 select character_id,count(*) as views from public.author_character_daily_views
 where view_day between (now() at time zone 'Asia/Phnom_Penh')::date-6 and (now() at time zone 'Asia/Phnom_Penh')::date group by character_id
), ranked as (
 select c.id as character_id,coalesce(v.views,0) as views_7d,
 md5(c.id::text||':'||floor(extract(epoch from now())/1800)::bigint::text) as tie_order
 from public.author_registered_characters c join public.author_pages a on a.id::text=c.author_id and a.status='active'
 left join counts v on v.character_id=c.id
 where c.deleted_at is null and c.payload->>'visibility'='public'
 and exists(select 1 from public.author_character_media m where m.character_id=c.id and m.author_id=c.author_id and m.kind='profile' and m.state='attached' and m.url=c.payload->>'profile_url')
 order by views_7d desc,tie_order,c.id limit 10
)
select jsonb_build_object('ok',true,'items',coalesce(jsonb_agg(jsonb_build_object('id',character_id,'views_7d',views_7d) order by views_7d desc,tie_order,character_id),'[]'::jsonb),'generated_at',now()) from ranked;
$$;

-- Recheck EVERY cached candidate against live public eligibility; preserve rank order.
-- Backend may refresh cached IDs early on a miss. Never use stale card payloads.
create or replace function public.author_character_public_cards_v1(p_ids uuid[])
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
select jsonb_build_object('ok',true,'items',coalesce(jsonb_agg(jsonb_build_object(
 'id',c.id,'name',c.payload->>'name','profile_url',m.url,'author_name',a.page_name,'author_username',a.page_username
) order by x.ord),'[]'::jsonb))
from unnest((coalesce(p_ids,array[]::uuid[]))[1:10]) with ordinality x(id,ord)
join public.author_registered_characters c on c.id=x.id and c.deleted_at is null and c.payload->>'visibility'='public'
join public.author_pages a on a.id::text=c.author_id and a.status='active'
join public.author_character_media m on m.character_id=c.id and m.author_id=c.author_id and m.kind='profile' and m.state='attached' and m.url=c.payload->>'profile_url';
$$;

create or replace function public.author_character_public_detail_v1(p_id uuid)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
select coalesce((select jsonb_build_object('ok',true,'character',jsonb_build_object(
 'id',c.id,'name',c.payload->>'name','nickname',c.payload->>'nickname','gender',c.payload->>'gender',
 'age',c.payload->>'age','role',c.payload->>'role','birthday',c.payload->>'birthday','height',c.payload->>'height',
 'occupation',c.payload->>'occupation','personality',c.payload->>'personality','biography',c.payload->>'biography',
 'relationships',c.payload->>'relationships','profile_url',m.url,'author_name',a.page_name,'author_username',a.page_username,
 'gallery_urls',coalesce((select jsonb_agg(g.url order by g.ord) from jsonb_array_elements_text(c.payload->'gallery_urls') with ordinality g(url,ord)
 join public.author_character_media gm on gm.url=g.url and gm.character_id=c.id and gm.author_id=c.author_id and gm.kind='gallery' and gm.state='attached'),'[]'::jsonb),
 'related_story_id',(select s.id::text from public.stories s where s.id::text=c.related_story_id and s.author_id::text=c.author_id and s.status='published' and s.deleted_at is null limit 1),
 'views_7d',(select count(*) from public.author_character_daily_views v where v.character_id=c.id and v.view_day between (now() at time zone 'Asia/Phnom_Penh')::date-6 and (now() at time zone 'Asia/Phnom_Penh')::date)
 )) from public.author_registered_characters c
 join public.author_pages a on a.id::text=c.author_id and a.status='active'
 join public.author_character_media m on m.character_id=c.id and m.author_id=c.author_id and m.kind='profile' and m.state='attached' and m.url=c.payload->>'profile_url'
 where c.id=p_id and c.deleted_at is null and c.payload->>'visibility'='public'),jsonb_build_object('ok',false,'code','CHARACTER_NOT_FOUND'));
$$;
revoke all on function public.author_character_top10_v1(),public.author_character_public_cards_v1(uuid[]),public.author_character_public_detail_v1(uuid) from public,anon,authenticated;
grant execute on function public.author_character_top10_v1(),public.author_character_public_cards_v1(uuid[]),public.author_character_public_detail_v1(uuid) to service_role;
commit;
