select to_regclass('public.promotion_diagnostics_batch_receipts') is not null as receipt_table_exists,
 to_regprocedure('public.promotion_diagnostics_record_v2(jsonb)') is not null as retry_rpc_exists;
select not has_function_privilege('anon','public.promotion_diagnostics_record_v2(jsonb)','execute') as anon_blocked,
 not has_function_privilege('authenticated','public.promotion_diagnostics_record_v2(jsonb)','execute') as reader_blocked,
 has_function_privilege('service_role','public.promotion_diagnostics_record_v2(jsonb)','execute') as service_allowed;
