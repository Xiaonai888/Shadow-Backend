-- Read-only preflight. Run before the migration, no catalog scans.
with required(table_schema,table_name,column_name) as (values
 ('public','stories','story_type'),('public','stories','main_genre'),('public','stories','description'),
 ('public','stories','author_id'),('public','author_pages','page_name'),
 ('shadow_seo','catalog','id'),('shadow_seo','journal','revision'),('shadow_seo','catalog_state','ready'))
select r.*, c.data_type, (c.column_name is not null) as present
from required r left join information_schema.columns c using(table_schema,table_name,column_name)
order by r.table_schema,r.table_name,r.column_name;

select t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) as definition
from pg_trigger t where not t.tgisinternal and t.tgname in
 ('shadow_seo_story_update_v1','shadow_seo_author_update_v1') order by t.tgname;

select to_regclass('shadow_seo.eligible_story') is not null as eligibility_present,
 to_regprocedure('public.shadow_seo_refresh_ids_v1(uuid[])') is not null as writer_present,
 to_regprocedure('public.shadow_seo_catalog_page_v1(text,bigint,bigint,text,integer)') is not null as reader_present,
 to_regprocedure('shadow_seo.enqueue_dirty(text,uuid,boolean)') is not null as queue_present;
