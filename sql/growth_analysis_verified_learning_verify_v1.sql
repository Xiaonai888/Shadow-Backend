-- Read-only verification; expected true, true, false, false, false, true.
SELECT c.relrowsecurity AS rls_enabled,
 has_table_privilege('service_role',c.oid,'SELECT') AS service_read,
 has_table_privilege('anon',c.oid,'SELECT') AS anon_read,
 has_table_privilege('authenticated',c.oid,'SELECT') AS authenticated_read,
 has_table_privilege('service_role',c.oid,'INSERT') AS service_insert,
 EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.shadow_growth_action_center'::regclass AND t.tgname='shadow_growth_capture_learning' AND t.tgenabled='O') AS trigger_enabled
FROM pg_class c WHERE c.oid=to_regclass('public.shadow_growth_verified_learning');
