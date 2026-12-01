begin;
create or replace function public.shadow_ai_admin_chat_delete_turn_v1(p_admin_id text,p_chat_id uuid,p_message_id uuid)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare
  v_chat public.shadow_ai_admin_chats%rowtype;
  v_message public.shadow_ai_admin_chat_messages%rowtype;
  v_ids uuid[];
  v_first_seq bigint;
  v_first_text text;
  v_title text;
begin
  select * into v_chat from public.shadow_ai_admin_chats where admin_id=p_admin_id and id=p_chat_id for update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  select * into v_message from public.shadow_ai_admin_chat_messages where admin_id=p_admin_id and chat_id=p_chat_id and id=p_message_id and role='user';
  if not found then return jsonb_build_object('status','not_found'); end if;
  select array_agg(m.id order by m.seq) into v_ids from public.shadow_ai_admin_chat_messages m where m.admin_id=p_admin_id and m.chat_id=p_chat_id and m.client_request_id=v_message.client_request_id;
  if coalesce(cardinality(v_ids),0)<>2 then return jsonb_build_object('status','conflict'); end if;
  select seq into v_first_seq from public.shadow_ai_admin_chat_messages where admin_id=p_admin_id and chat_id=p_chat_id and role='user' order by seq limit 1;
  delete from public.shadow_ai_admin_chat_messages where admin_id=p_admin_id and chat_id=p_chat_id and id=any(v_ids);
  if v_message.seq=v_first_seq and v_chat.title=left(btrim(regexp_replace(v_message.text,'[[:space:]]+',' ','g')),100) then
    select text into v_first_text from public.shadow_ai_admin_chat_messages where admin_id=p_admin_id and chat_id=p_chat_id and role='user' order by seq limit 1;
    v_title:=coalesce(nullif(left(btrim(regexp_replace(v_first_text,'[[:space:]]+',' ','g')),100),''),'New chat');
    update public.shadow_ai_admin_chats set title=v_title where admin_id=p_admin_id and id=p_chat_id returning * into v_chat;
  end if;
  return jsonb_build_object('status','ok','chat',to_jsonb(v_chat),'deleted_ids',to_jsonb(v_ids));
end;
$$;
revoke all on function public.shadow_ai_admin_chat_delete_turn_v1(text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.shadow_ai_admin_chat_delete_turn_v1(text,uuid,uuid) to service_role;
commit;
