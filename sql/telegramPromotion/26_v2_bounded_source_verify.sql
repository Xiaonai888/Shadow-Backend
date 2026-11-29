with probe as materialized (
  select public.telegram_promotion_v2_bounded_candidate_page('km','night',to_char(now() at time zone 'Asia/Phnom_Penh','YYYY-MM-DD')||':verify',0,25) as data
), checks as (
  select 'function_exists' as test, to_regprocedure('public.telegram_promotion_v2_bounded_candidate_page(text,text,text,integer,integer)') is not null as passed, null::jsonb as detail
  union all
  select 'service_role_only',has_function_privilege('service_role','public.telegram_promotion_v2_bounded_candidate_page(text,text,text,integer,integer)','execute') and not has_function_privilege('anon','public.telegram_promotion_v2_bounded_candidate_page(text,text,text,integer,integer)','execute') and not has_function_privilege('authenticated','public.telegram_promotion_v2_bounded_candidate_page(text,text,text,integer,integer)','execute'),null
  union all
  select 'bounded_night_page', (data->>'scanned')::integer between 0 and 25 and jsonb_array_length(data->'candidates')<=(data->>'scanned')::integer and jsonb_typeof(data->'history')='array' and jsonb_typeof(data->'captions')='array',jsonb_build_object('scanned',data->'scanned','eligible',jsonb_array_length(data->'candidates'),'history',jsonb_array_length(data->'history'),'captions',jsonb_array_length(data->'captions')) from probe
  union all
  select 'candidate_safety',not exists(select 1 from jsonb_array_elements(data->'candidates') c where (c->>'publishedEpisodeCount')::integer<5 or (c->'story'->>'is_adult')::boolean is true or (c->'episode'->>'is_adult')::boolean is true or public.telegram_promotion_language_v1(c->'story'->>'story_language') is distinct from 'km' or c->'story'->>'status' is distinct from 'published' or c->'episode'->>'status' is distinct from 'published'),null from probe
)
select test,coalesce(passed,false) as passed,detail from checks order by test;
