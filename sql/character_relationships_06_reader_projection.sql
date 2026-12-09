-- Batch 02 / 6. Narrow reader projection. No biography, private notes or gallery.
-- References are INTERNAL; the trusted backend must replace them with signed media grants.
begin;
create or replace view public.cr_reader_members_v1 with (security_invoker=true) as
select s.id as structure_id,m.character_id,m.display_name,m.level,media.url as profile_url
from public.character_relationship_structures s
join public.author_pages a on a.id::text=s.author_id and a.status='active'
join public.character_relationship_members m on m.structure_id=s.id
join public.author_registered_characters c on c.id=m.character_id and c.author_id=s.author_id
  and c.deleted_at is null and c.payload->>'visibility'='public'
join public.author_character_media media on media.url=c.payload->>'profile_url'
  and media.character_id=c.id and media.author_id=c.author_id and media.kind='profile' and media.state='attached'
where s.deleted_at is null and s.visibility='public';
revoke all on public.cr_reader_members_v1 from public,anon,authenticated,service_role;
grant select on public.cr_reader_members_v1 to service_role;
create index if not exists cr_public_structures_idx on public.character_relationship_structures(author_id,id)
  where deleted_at is null and visibility='public';
commit;
