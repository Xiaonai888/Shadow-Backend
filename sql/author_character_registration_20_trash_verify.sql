-- Read-only production verification. Does not invoke mutation or cleanup RPCs.
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS arguments,
 has_function_privilege('service_role',p.oid,'EXECUTE') AS backend_allowed,
 has_function_privilege('anon',p.oid,'EXECUTE') AS anonymous_allowed,
 has_function_privilege('authenticated',p.oid,'EXECUTE') AS direct_user_allowed
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('author_character_trash_list_v1','author_character_trash_action_v1','author_character_trash_expire_v1');
SELECT column_name,data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='author_registered_characters' AND column_name IN ('deleted_at','trash_expires_at','trash_author_hidden_at');
