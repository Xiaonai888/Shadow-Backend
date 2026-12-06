-- Conservative title-only projection. This view is private; never expose it as
-- a public endpoint. Existing story/episode indexes support bounded lookups.
-- Adult, hidden, restricted, disabled, unpublished and ownerless rows excluded.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
-- This correction must be applied before the first catalog activation.
-- Lock the singleton so activation cannot race the view replacement.
do $$
declare v_ready boolean;
begin
  select ready into strict v_ready from shadow_seo.catalog_state where singleton for update;
  if v_ready then raise exception 'SEO_LANGUAGE_MAPPING_REQUIRES_INACTIVE_CATALOG'; end if;
end $$;
create or replace view shadow_seo.eligible_story as
select s.id, t.title, lang.language
from public.stories s
left join public.author_pages a on a.id = s.author_id
left join public.users au on au.id = a.user_id
left join public.users u on u.id = s.user_id
cross join lateral (
  select btrim(s.title, U&'\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') as title
) t
-- Story creation/edit uses full English language names. Also accept existing
-- canonical codes; unknown languages are excluded, never guessed.
cross join lateral (
  select case lower(btrim(s.story_language))
    when 'khmer' then 'km' when 'km' then 'km'
    when 'english' then 'en' when 'en' then 'en'
    when 'chinese' then 'zh' when 'zh' then 'zh'
    when 'japanese' then 'ja' when 'ja' then 'ja'
    when 'korean' then 'ko' when 'ko' then 'ko'
    else null::text
  end as language
) lang
where s.status = 'published'
  and s.deleted_at is null
  and s.admin_visibility_status = 'active'
  and coalesce(s.ranking_visibility_status, 'visible') = 'visible'
  and s.is_adult = false
  and (s.is_shadow_exclusive = false or (s.is_shadow_exclusive = true and s.exclusive_status = 'approved'))
  and lang.language is not null
  and char_length(t.title) between 1 and 500
  and s.title !~ U&'[\0001-\001F\007F-\009F\202A-\202E\2066-\2069]'
  and (s.author_id is not null or s.user_id is not null)
  and (s.user_id is null or u.is_active is true)
  and (s.author_id is null or (a.status = 'active' and coalesce(a.admin_status,'active') = 'active' and au.is_active is true))
  and exists (
    select 1 from public.episodes e
    where e.story_id = s.id and e.deleted_at is null and e.status = 'published'
      and (e.first_published_at is null or e.first_published_at <= now())
  );
revoke all on shadow_seo.eligible_story from public, anon, authenticated, service_role;
commit;
