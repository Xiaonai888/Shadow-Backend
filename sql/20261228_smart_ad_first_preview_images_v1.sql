-- Batch 67. Run in Supabase SQL Editor before enabling the preview RPC.
-- Read-only, service-role-only. No changes to stories, slides or authorization.
BEGIN;
CREATE OR REPLACE FUNCTION public.smart_ad_first_preview_images_v1(p_story_ids uuid[])
RETURNS TABLE (story_id uuid, image_url text)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
  WITH ids AS (
    SELECT DISTINCT unnest(p_story_ids) AS story_id
    WHERE cardinality(p_story_ids) BETWEEN 1 AND 100
  )
  SELECT DISTINCT ON (slide.story_id)
    slide.story_id,
    slide.image_url::text
  FROM public.story_carousel_slides AS slide
  JOIN ids ON ids.story_id = slide.story_id
  WHERE slide.is_active = true
    AND slide.image_url IS NOT NULL
    AND slide.image_url::text <> ''
  ORDER BY slide.story_id, slide.sort_order ASC NULLS LAST,
           slide.image_url ASC;
$function$;
REVOKE ALL ON FUNCTION public.smart_ad_first_preview_images_v1(uuid[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.smart_ad_first_preview_images_v1(uuid[])
  TO service_role;
COMMIT;
