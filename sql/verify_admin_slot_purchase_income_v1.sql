select
  to_regprocedure('public.get_admin_slot_purchase_income_v1(timestamptz,timestamptz,text,text,integer,boolean)') is not null as rpc_installed,
  has_function_privilege('service_role','public.get_admin_slot_purchase_income_v1(timestamptz,timestamptz,text,text,integer,boolean)','EXECUTE') as service_role_allowed,
  not has_function_privilege('anon','public.get_admin_slot_purchase_income_v1(timestamptz,timestamptz,text,text,integer,boolean)','EXECUTE')
  and not has_function_privilege('authenticated','public.get_admin_slot_purchase_income_v1(timestamptz,timestamptz,text,text,integer,boolean)','EXECUTE') as browser_roles_denied;
select public.get_admin_slot_purchase_income_v1(null,null,'character','',1,true) as slot_income_summary;
