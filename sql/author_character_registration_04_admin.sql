-- Apply after character migrations 01, 02 and 03.
-- Read-only monitoring RPC. No character text, private notes, image URLs or wallet balances are returned.
begin;
create or replace function public.admin_character_registration_overview_v1(
  p_search text default '', p_page integer default 1, p_limit integer default 20
) returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
with params as (
  select lower(left(btrim(coalesce(p_search,'')),100)) as term,
    least(100000,greatest(1,coalesce(p_page,1))) as page,
    least(50,greatest(1,coalesce(p_limit,20))) as lim
), matches as (
  select q.author_id, q.unlocked_at, q.purchased_slots,
    a.page_name, a.page_username, a.status
  from public.author_character_quotas q
  left join public.author_pages a on a.id::text=q.author_id
  cross join params p
  where p.term='' or strpos(lower(concat_ws(' ',a.page_name,a.page_username,q.author_id)),p.term)>0
), page_rows as (
  select * from matches order by lower(coalesce(page_name,'')),author_id
  limit (select lim from params) offset (select (page-1)*lim from params)
), details as (
  select r.author_id,r.page_name,r.page_username,r.status,r.unlocked_at,
    case when r.unlocked_at is null then 10 else 100 end as free_slots,
    r.purchased_slots, (case when r.unlocked_at is null then 10 else 100 end)+r.purchased_slots as total_slots,
    c.used_slots, greatest(0,(case when r.unlocked_at is null then 10 else 100 end)+r.purchased_slots-c.used_slots) as available_slots,
    m.image_count,m.image_bytes,b.purchase_count,b.diamonds_spent
  from page_rows r
  cross join lateral (select count(*) as used_slots from public.author_registered_characters c where c.author_id=r.author_id and c.deleted_at is null) c
  cross join lateral (select count(*) as image_count,coalesce(sum(bytes),0) as image_bytes from public.author_character_media m where m.author_id=r.author_id and m.state='attached') m
  cross join lateral (select count(*) as purchase_count,coalesce(sum(total_diamonds),0) as diamonds_spent from public.author_character_slot_purchases b where b.author_id=r.author_id) b
), global_quota as (
  select count(*) as registered_author_pages,count(*) filter(where unlocked_at is not null) as unlocked_author_pages,
    coalesce(sum(purchased_slots),0) as purchased_slots from public.author_character_quotas
), global_chars as (
  select count(*) as active_characters from public.author_registered_characters where deleted_at is null
), global_media as (
  select count(*) filter(where state='attached') as attached_images,
    coalesce(sum(bytes) filter(where state='attached'),0) as attached_bytes,
    count(*) filter(where state='staged') as staged_images,
    count(*) filter(where state='retired') as retired_images from public.author_character_media
), global_purchases as (
  select count(*) as purchase_count,coalesce(sum(total_diamonds),0) as diamonds_spent,
    coalesce(sum(quantity),0) as purchased_slots_ledger from public.author_character_slot_purchases
)
select jsonb_build_object('ok',true,
  'summary',to_jsonb(gq)||to_jsonb(gc)||to_jsonb(gm)||to_jsonb(gb),
  'items',coalesce((select jsonb_agg(to_jsonb(d) order by lower(coalesce(d.page_name,'')),d.author_id) from details d),'[]'::jsonb),
  'page',p.page,'limit',p.lim,'total',(select count(*) from matches),
  'has_more',(select count(*) from matches)>p.page*p.lim)
from params p cross join global_quota gq cross join global_chars gc cross join global_media gm cross join global_purchases gb;
$$;
revoke all on function public.admin_character_registration_overview_v1(text,integer,integer) from public,anon,authenticated;
grant execute on function public.admin_character_registration_overview_v1(text,integer,integer) to service_role;
commit;
