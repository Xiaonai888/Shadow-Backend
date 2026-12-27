-- Read-only production verification. No private content returned.
select to_regprocedure('public.admin_character_trash_overview_v1(text,integer,integer)') is not null as rpc_exists;
select has_function_privilege('anon','public.admin_character_trash_overview_v1(text,integer,integer)','execute') as anon_can_execute,
 has_function_privilege('authenticated','public.admin_character_trash_overview_v1(text,integer,integer)','execute') as authenticated_can_execute,
 has_function_privilege('service_role','public.admin_character_trash_overview_v1(text,integer,integer)','execute') as service_can_execute;
select count(*) filter(where trash_expires_at>now()) as retained,
 count(*) filter(where trash_expires_at>now() and trash_author_hidden_at is not null) as author_removed,
 count(*) filter(where trash_expires_at is not null and trash_expires_at<>deleted_at+interval '2160 hours') as invalid_retention
from public.author_registered_characters;
