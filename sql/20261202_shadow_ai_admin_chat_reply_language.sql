begin;
create or replace function public.shadow_ai_admin_chat_append_v1(p_admin_id text,p_chat_id uuid,p_request_id uuid,p_expected_seq bigint,p_text text,p_settings jsonb,p_answer jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare
  v_chat public.shadow_ai_admin_chats%rowtype;
  v_existing jsonb;
  v_last bigint;
  v_title text;
  v_reply_language text;
  v_chat_settings jsonb;
begin
  select * into v_chat from public.shadow_ai_admin_chats where admin_id=p_admin_id and id=p_chat_id for update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  select jsonb_agg(to_jsonb(m) order by m.seq) into v_existing from public.shadow_ai_admin_chat_messages m where m.chat_id=p_chat_id and m.admin_id=p_admin_id and m.client_request_id=p_request_id;
  if v_existing is not null then
    if jsonb_array_length(v_existing)<>2 or v_existing->0->>'text' is distinct from p_text or v_existing->0->>'scope' is distinct from p_settings->>'scope' or v_existing->0->>'language' is distinct from p_settings->>'language' then return jsonb_build_object('status','conflict'); end if;
    return jsonb_build_object('status','ok','chat',to_jsonb(v_chat),'messages',v_existing);
  end if;
  if v_chat.archived then return jsonb_build_object('status','archived'); end if;
  select coalesce(max(seq),0) into v_last from public.shadow_ai_admin_chat_messages where admin_id=p_admin_id and chat_id=p_chat_id;
  if p_expected_seq is distinct from v_last then return jsonb_build_object('status','conflict'); end if;
  if p_request_id is null or p_text is null or char_length(btrim(p_text)) not between 1 and 2000 or p_settings is null or jsonb_typeof(p_settings)<>'object' or p_answer is null or jsonb_typeof(p_answer)<>'object' or coalesce(char_length(btrim(p_answer->>'text')),0) not between 1 and 12000 then return jsonb_build_object('status','invalid'); end if;
  if coalesce(p_settings->>'mode','') not in ('full_knowledge','local_only','preorder_simulation') or coalesce(p_settings->>'scope','') not in ('general','preorder','discover','support','reader','author','account','diamonds','pdf') or coalesce(p_settings->>'language','') not in ('km','en','zh','ja','ko') then return jsonb_build_object('status','invalid'); end if;
  v_reply_language:=p_settings->>'language';
  if p_answer ? 'language' then
    if coalesce(p_answer->>'language','') not in ('km','en','zh','ja','ko') then return jsonb_build_object('status','invalid'); end if;
    v_reply_language:=p_answer->>'language';
  end if;
  v_chat_settings:=jsonb_set(p_settings,'{language}',to_jsonb(v_reply_language));
  insert into public.shadow_ai_admin_chat_messages(admin_id,chat_id,client_request_id,role,text,scope,language) values(p_admin_id,p_chat_id,p_request_id,'user',p_text,p_settings->>'scope',p_settings->>'language');
  insert into public.shadow_ai_admin_chat_messages(admin_id,chat_id,client_request_id,role,text,kind,source,scope,language,processing_ms,knowledge_version) values(p_admin_id,p_chat_id,p_request_id,'assistant',p_answer->>'text',p_answer->>'kind',left(p_answer->>'source',120),p_settings->>'scope',v_reply_language,(p_answer->>'processing_ms')::double precision,(p_answer->>'knowledge_version')::integer);
  v_title:=case when v_last=0 and v_chat.title='New chat' then left(btrim(regexp_replace(p_text,'[[:space:]]+',' ','g')),100) else v_chat.title end;
  update public.shadow_ai_admin_chats set title=v_title,settings=v_chat_settings,updated_at=clock_timestamp() where admin_id=p_admin_id and id=p_chat_id returning * into v_chat;
  select jsonb_agg(to_jsonb(m) order by m.seq) into v_existing from public.shadow_ai_admin_chat_messages m where m.chat_id=p_chat_id and m.admin_id=p_admin_id and m.client_request_id=p_request_id;
  return jsonb_build_object('status','ok','chat',to_jsonb(v_chat),'messages',v_existing);
end;
$$;
revoke all on function public.shadow_ai_admin_chat_append_v1(text,uuid,uuid,bigint,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.shadow_ai_admin_chat_append_v1(text,uuid,uuid,bigint,text,jsonb,jsonb) to service_role;
commit;
