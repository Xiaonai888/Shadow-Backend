-- Read-only. Run before configuring or migrating the private character bucket.
-- Counts only; no URLs, user identities, image paths, or payloads returned.
select state,kind,
 case when url like 'https://character-media.invalid/author-characters/%' then 'PRIVATE_REFERENCE' else 'LEGACY_REFERENCE' end as reference_type,
 count(*) as objects,coalesce(sum(bytes),0) as total_bytes
from public.author_character_media
group by 1,2,3 order by 1,2,3;
-- The database cannot verify R2 accessibility, migration, or cached copies.
-- A legacy reference may remain as an opaque identifier after the object is moved.
