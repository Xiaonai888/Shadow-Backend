-- Read-only post-migration checks. No production content is returned, no backfill.
select table_name,column_name,data_type from information_schema.columns
where table_schema='shadow_seo' and table_name in ('catalog','journal') and column_name='preview' order by table_name;
select t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) as definition from pg_trigger t
where not t.tgisinternal and t.tgname in ('shadow_seo_story_update_v1','shadow_seo_author_update_v1') order by t.tgname;
select shadow_seo.preview_text('  A   B  ',100)='A B' as whitespace_ok,
 char_length(shadow_seo.preview_text(repeat('ក',250),200))=200 as length_ok,
 shadow_seo.preview_text(U&'A\202EB',100) is null as bidi_rejected,
 shadow_seo.preview_text('  ',100) is null as empty_omitted;
select has_function_privilege('anon','public.shadow_seo_catalog_page_v1(text,bigint,bigint,text,integer)','EXECUTE') as anon_can_read,
 has_function_privilege('authenticated','public.shadow_seo_catalog_page_v1(text,bigint,bigint,text,integer)','EXECUTE') as authenticated_can_read,
 has_function_privilege('service_role','public.shadow_seo_catalog_page_v1(text,bigint,bigint,text,integer)','EXECUTE') as service_can_read;
select ready,revision,journal_floor from shadow_seo.catalog_state where singleton;
