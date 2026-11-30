begin;
create table if not exists public.shadow_ai_admin_chat_projects (
  id uuid primary key default gen_random_uuid(),
  admin_id text not null check (char_length(admin_id) between 1 and 128),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  created_at timestamptz not null default now(),
  unique(admin_id,id)
);
create table if not exists public.shadow_ai_admin_chats (
  id uuid primary key default gen_random_uuid(),
  admin_id text not null check (char_length(admin_id) between 1 and 128),
  project_id uuid,
  client_request_id uuid not null,
  title text not null default 'New chat' check (char_length(btrim(title)) between 1 and 120),
  pinned boolean not null default false,
  archived boolean not null default false,
  settings jsonb not null default '{"mode":"full_knowledge","scope":"general","language":"km"}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(admin_id,id),
  unique(admin_id,client_request_id),
  foreign key(admin_id,project_id) references public.shadow_ai_admin_chat_projects(admin_id,id)
);
create table if not exists public.shadow_ai_admin_chat_messages (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  admin_id text not null,
  chat_id uuid not null,
  client_request_id uuid not null,
  role text not null check(role in ('user','assistant')),
  text text not null check(char_length(btrim(text)) between 1 and 12000),
  kind text,
  source text,
  scope text not null,
  language text not null,
  processing_ms double precision,
  knowledge_version integer,
  feedback text check(feedback in ('up','down')),
  created_at timestamptz not null default now(),
  foreign key(admin_id,chat_id) references public.shadow_ai_admin_chats(admin_id,id) on delete cascade,
  unique(chat_id,client_request_id,role)
);
create index if not exists shadow_ai_admin_projects_page_idx on public.shadow_ai_admin_chat_projects(admin_id,created_at desc,id desc);
create index if not exists shadow_ai_admin_chats_page_idx on public.shadow_ai_admin_chats(admin_id,archived,pinned desc,updated_at desc,id desc);
create index if not exists shadow_ai_admin_chats_project_page_idx on public.shadow_ai_admin_chats(admin_id,project_id,archived,pinned desc,updated_at desc,id desc);
create index if not exists shadow_ai_admin_messages_page_idx on public.shadow_ai_admin_chat_messages(admin_id,chat_id,seq desc);
alter table public.shadow_ai_admin_chat_projects enable row level security;
alter table public.shadow_ai_admin_chats enable row level security;
alter table public.shadow_ai_admin_chat_messages enable row level security;
revoke all on public.shadow_ai_admin_chat_projects,public.shadow_ai_admin_chats,public.shadow_ai_admin_chat_messages from public,anon,authenticated;
grant select,insert,update,delete on public.shadow_ai_admin_chat_projects,public.shadow_ai_admin_chats,public.shadow_ai_admin_chat_messages to service_role;
grant usage,select on sequence public.shadow_ai_admin_chat_messages_seq_seq to service_role;

create or replace function public.shadow_ai_admin_chat_append_v1(p_admin_id text,p_chat_id uuid,p_request_id uuid,p_expected_seq bigint,p_text text,p_settings jsonb,p_answer jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,public as $$
declare
  v_chat public.shadow_ai_admin_chats%rowtype;
  v_existing jsonb;
  v_last bigint;
  v_title text;
begin
  select * into v_chat from public.shadow_ai_admin_chats where admin_id=p_admin_id and id=p_chat_id for update;
  if not found then return jsonb_build_object('status','not_found'); end if;
  select jsonb_agg(to_jsonb(m) order by m.seq) into v_existing from public.shadow_ai_admin_chat_messages m where m.chat_id=p_chat_id and m.admin_id=p_admin_id and m.client_request_id=p_request_id;
  if v_existing is not null then
    if jsonb_array_length(v_existing)<>2 or v_existing->0->>'text' is distinct from p_text then return jsonb_build_object('status','conflict'); end if;
    return jsonb_build_object('status','ok','chat',to_jsonb(v_chat),'messages',v_existing);
  end if;
  if v_chat.archived then return jsonb_build_object('status','archived'); end if;
  select coalesce(max(seq),0) into v_last from public.shadow_ai_admin_chat_messages where admin_id=p_admin_id and chat_id=p_chat_id;
  if p_expected_seq is distinct from v_last then return jsonb_build_object('status','conflict'); end if;
  if p_request_id is null or p_text is null or char_length(btrim(p_text)) not between 1 and 2000 or p_settings is null or jsonb_typeof(p_settings)<>'object' or p_answer is null or jsonb_typeof(p_answer)<>'object' or coalesce(char_length(btrim(p_answer->>'text')),0) not between 1 and 12000 then return jsonb_build_object('status','invalid'); end if;
  if coalesce(p_settings->>'mode','') not in ('full_knowledge','local_only','preorder_simulation') or coalesce(p_settings->>'scope','') not in ('general','preorder','discover','support','reader','author','account','diamonds','pdf') or coalesce(p_settings->>'language','') not in ('km','en','zh','ja','ko') then return jsonb_build_object('status','invalid'); end if;
  insert into public.shadow_ai_admin_chat_messages(admin_id,chat_id,client_request_id,role,text,scope,language) values(p_admin_id,p_chat_id,p_request_id,'user',p_text,p_settings->>'scope',p_settings->>'language');
  insert into public.shadow_ai_admin_chat_messages(admin_id,chat_id,client_request_id,role,text,kind,source,scope,language,processing_ms,knowledge_version) values(p_admin_id,p_chat_id,p_request_id,'assistant',p_answer->>'text',p_answer->>'kind',left(p_answer->>'source',120),p_settings->>'scope',p_settings->>'language',(p_answer->>'processing_ms')::double precision,(p_answer->>'knowledge_version')::integer);
  v_title:=case when v_last=0 and v_chat.title='New chat' then left(btrim(regexp_replace(p_text,'[[:space:]]+',' ','g')),100) else v_chat.title end;
  update public.shadow_ai_admin_chats set title=v_title,settings=p_settings,updated_at=clock_timestamp() where admin_id=p_admin_id and id=p_chat_id returning * into v_chat;
  select jsonb_agg(to_jsonb(m) order by m.seq) into v_existing from public.shadow_ai_admin_chat_messages m where m.chat_id=p_chat_id and m.admin_id=p_admin_id and m.client_request_id=p_request_id;
  return jsonb_build_object('status','ok','chat',to_jsonb(v_chat),'messages',v_existing);
end;
$$;
revoke all on function public.shadow_ai_admin_chat_append_v1(text,uuid,uuid,bigint,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.shadow_ai_admin_chat_append_v1(text,uuid,uuid,bigint,text,jsonb,jsonb) to service_role;
commit;
