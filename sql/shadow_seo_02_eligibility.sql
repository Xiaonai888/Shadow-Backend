-- Conservative title-only projection. This view is private; never expose it as
-- a public endpoint. Existing story/episode indexes support bounded lookups.
-- Adult, hidden, restricted, disabled, unpublished and ownerless rows excluded.
begin;
create or replace view shadow_seo.eligible_story as
select s.id, t.title, s.story_language as language
from public.stories s
left join public.author_pages a on a.id = s.author_id
left join public.users au on au.id = a.user_id
left join public.users u on u.id = s.user_id
cross join lateral (
  select btrim(s.title, U&'\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') as title
) t
where s.status = 'published'
  and s.deleted_at is null
  and s.admin_visibility_status = 'active'
  and coalesce(s.ranking_visibility_status, 'visible') = 'visible'
  and s.is_adult = false
  and (s.is_shadow_exclusive = false or (s.is_shadow_exclusive = true and s.exclusive_status = 'approved'))
  and s.story_language in ('km','en','zh','ja','ko')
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
