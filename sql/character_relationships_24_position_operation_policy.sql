-- Position Update 02 / 24. Validate new operations before they enter a draft.
-- Standalone helper; the existing workspace validator is not replaced in this batch.
begin;
create or replace function public.cr_position_validate_operation_v1(p_operation jsonb)
returns void language plpgsql immutable security invoker set search_path=public,pg_temp as $$
declare a text; c uuid; anchor uuid; target integer;
begin
  if p_operation is null or jsonb_typeof(p_operation) is distinct from 'object' then
    raise exception 'CR_INVALID_PAYLOAD';
  end if;
  a:=p_operation->>'action';
  if a is null or a not in ('swap_order','relocate') then raise exception 'CR_INVALID_ACTION'; end if;
  if jsonb_typeof(p_operation->'character_id') is distinct from 'string' then raise exception 'CR_INVALID_PAYLOAD'; end if;
  c:=(p_operation->>'character_id')::uuid;
  if c is null then raise exception 'CR_INVALID_PAYLOAD'; end if;
  if a='swap_order' then
    if exists(select 1 from jsonb_object_keys(p_operation) as k(key) where key not in ('action','character_id','anchor_id'))
      or jsonb_typeof(p_operation->'anchor_id') is distinct from 'string' then raise exception 'CR_INVALID_PAYLOAD'; end if;
    anchor:=(p_operation->>'anchor_id')::uuid;
    if anchor is null or anchor=c then raise exception 'CR_INVALID_CONNECTION'; end if;
  else
    if exists(select 1 from jsonb_object_keys(p_operation) as k(key) where key not in
      ('action','character_id','scope','target_level','allow_edge_changes'))
      or jsonb_typeof(p_operation->'scope') is distinct from 'string'
      or p_operation->>'scope' not in ('character','branch','level')
      or jsonb_typeof(p_operation->'target_level') is distinct from 'number'
      or (p_operation->>'target_level') !~ '^(0|[1-9][0-9]{0,3})$'
      or (p_operation ? 'allow_edge_changes' and jsonb_typeof(p_operation->'allow_edge_changes') is distinct from 'boolean') then
      raise exception 'CR_INVALID_PAYLOAD';
    end if;
    target:=(p_operation->>'target_level')::integer;
    if target not between 0 and 9999 then raise exception 'CR_LEVEL_LIMIT'; end if;
  end if;
exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'CR_INVALID_PAYLOAD';
end $$;
revoke all on function public.cr_position_validate_operation_v1(jsonb) from public,anon,authenticated;
grant execute on function public.cr_position_validate_operation_v1(jsonb) to service_role;
commit;
