-- Extend existing validator; keep all legacy operations and size limits.
begin;
create or replace function public.cr_workspace_validate_operations_v1(p_operations jsonb)
returns void language plpgsql immutable security invoker set search_path=public,pg_temp as $$
declare o jsonb; a text; c uuid; anchor uuid; replacement uuid;
begin
  if p_operations is null or jsonb_typeof(p_operations)<>'array' then raise exception 'CR_INVALID_PAYLOAD'; end if;
  if jsonb_array_length(p_operations)>500 or octet_length(p_operations::text)>262144 then raise exception 'CR_DRAFT_LIMIT'; end if;
  for o in select value from jsonb_array_elements(p_operations) loop
    if jsonb_typeof(o)<>'object' then raise exception 'CR_INVALID_PAYLOAD'; end if;
    if o->>'action' in ('swap_order','relocate') then
      perform public.cr_position_validate_operation_v1(o);
      continue;
    end if;
    if exists(select 1 from jsonb_object_keys(o) as k(key) where key not in
      ('action','character_id','anchor_id','display_name','position','label','replace_source_id','include_branch')) then raise exception 'CR_INVALID_PAYLOAD'; end if;
    a:=o->>'action';
    if a is null or a not in ('add','edit','remove','connect','edit_connection','disconnect','move') then raise exception 'CR_INVALID_ACTION'; end if;
    if jsonb_typeof(o->'character_id') is distinct from 'string' then raise exception 'CR_INVALID_PAYLOAD'; end if;
    c:=(o->>'character_id')::uuid;
    anchor:=(o->>'anchor_id')::uuid;
    replacement:=(o->>'replace_source_id')::uuid;
    if (o->>'anchor_id' is not null and jsonb_typeof(o->'anchor_id')<>'string') or
       (o->>'replace_source_id' is not null and jsonb_typeof(o->'replace_source_id')<>'string') then raise exception 'CR_INVALID_PAYLOAD'; end if;
    if a in ('add','edit') and (jsonb_typeof(o->'display_name') is distinct from 'string' or char_length(btrim(o->>'display_name')) not between 1 and 200) then raise exception 'CR_INVALID_PAYLOAD'; end if;
    if a in ('connect','edit_connection','disconnect','move') and anchor is null then raise exception 'CR_ANCHOR_REQUIRED'; end if;
    if anchor=c or replacement=c then raise exception 'CR_INVALID_CONNECTION'; end if;
    if a in ('connect','move') or (a='add' and anchor is not null) then
      if jsonb_typeof(o->'position') is distinct from 'string' or o->>'position' not in ('same','below') then raise exception 'CR_INVALID_CONNECTION'; end if;
    end if;
    if a in ('connect','move','edit_connection') or (a='add' and anchor is not null) then
      if jsonb_typeof(o->'label') is distinct from 'string' or char_length(btrim(o->>'label')) not between 1 and 100 then raise exception 'CR_INVALID_CONNECTION'; end if;
    end if;
    if o ? 'include_branch' and jsonb_typeof(o->'include_branch') is distinct from 'boolean' then raise exception 'CR_INVALID_PAYLOAD'; end if;
    if replacement is not null and a<>'move' then raise exception 'CR_INVALID_PAYLOAD'; end if;
  end loop;
exception when invalid_text_representation then raise exception 'CR_INVALID_PAYLOAD';
end $$;
revoke all on function public.cr_workspace_validate_operations_v1(jsonb) from public,anon,authenticated;
grant execute on function public.cr_workspace_validate_operations_v1(jsonb) to service_role;
commit;
