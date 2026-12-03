-- Read-only audit of current database records. No wallet debits or object changes.
with checks as (
  select 'Purchased slots agree with purchase ledger' as check_name, count(*) as issue_count
  from public.author_character_quotas q
  left join (select author_id,sum(quantity) as slots from public.author_character_slot_purchases group by author_id) b on b.author_id=q.author_id
  where q.purchased_slots <> coalesce(b.slots,0)
  union all
  select 'Purchase receipts use 10 diamonds per slot',count(*) from public.author_character_slot_purchases
  where unit_price_diamonds<>10 or total_diamonds<>quantity*10 or diamond_balance_after<>diamond_balance_before-total_diamonds
  union all
  select 'Active characters do not exceed quota',count(*) from public.author_character_quotas q
  join (select author_id,count(*) as used_slots from public.author_registered_characters where deleted_at is null group by author_id) c on c.author_id=q.author_id
  where c.used_slots>(case when q.unlocked_at is null then 10 else 100 end)+q.purchased_slots
  union all
  select 'Attached media belongs to active character of same author',count(*)
  from public.author_character_media m left join public.author_registered_characters c on c.id=m.character_id
  where m.state='attached' and (c.id is null or c.deleted_at is not null or c.author_id<>m.author_id)
  union all
  select 'Character profile points to attached profile media',count(*)
  from public.author_registered_characters c where c.deleted_at is null and not exists (
    select 1 from public.author_character_media m where m.url=c.payload->>'profile_url' and m.author_id=c.author_id and m.character_id=c.id and m.state='attached' and m.kind='profile')
  union all
  select 'Character gallery points to attached gallery media',count(*)
  from public.author_registered_characters c cross join lateral jsonb_array_elements_text(c.payload->'gallery_urls') g(url)
  where c.deleted_at is null and not exists (
    select 1 from public.author_character_media m where m.url=g.url and m.author_id=c.author_id and m.character_id=c.id and m.state='attached' and m.kind='gallery')
  union all
  select 'Media size limits respected',count(*) from public.author_character_media
  where bytes<16 or bytes>case when kind='profile' then 204800 else 512000 end
  union all
  select 'Attached media appears in character payload',count(*) from public.author_character_media m join public.author_registered_characters c on c.id=m.character_id
  where m.state='attached' and not coalesce((m.kind='profile' and c.payload->>'profile_url'=m.url) or (m.kind='gallery' and (c.payload->'gallery_urls') ? m.url),false)
)
select check_name,case when issue_count=0 then 'PASS' else 'FAIL' end as result,issue_count from checks order by check_name;
