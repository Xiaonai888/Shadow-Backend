-- Run after migrations 01-04. Additive: existing CRUD and purchase RPCs remain intact.
begin;
alter table public.author_registered_characters add column if not exists related_story_id text;
create index if not exists author_character_related_story_idx on public.author_registered_characters(related_story_id) where deleted_at is null and related_story_id is not null;

-- Only published, non-deleted stories owned by this author are linkable.
create or replace function public.author_character_story_choices_v1(p_user_id text,p_search text default '',p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare v_author text; v_items jsonb; v_more boolean;
 v_offset integer := (least(100000,greatest(1,coalesce(p_page,1)))-1)*20;
begin
 select id::text into strict v_author from public.author_pages where user_id::text=p_user_id and status='active';
 with choices as (
  select s.id::text as story_id,s.title from public.stories s
  where s.author_id::text=v_author and s.status='published' and s.deleted_at is null
    and strpos(lower(coalesce(s.title,'')),lower(left(btrim(coalesce(p_search,'')),100)))>0
  order by lower(coalesce(s.title,'')),s.id offset v_offset limit 21
 ), numbered as (select *,row_number() over(order by lower(coalesce(title,'')),story_id) as rn from choices)
 select coalesce(jsonb_agg(jsonb_build_object('story_id',story_id,'title',title) order by rn) filter(where rn<=20),'[]'::jsonb),count(*)>20 into v_items,v_more from numbered;
 return jsonb_build_object('ok',true,'items',v_items,'has_more',v_more);
exception when no_data_found then raise exception 'CHARACTER_AUTHOR_REQUIRED'; when too_many_rows then raise exception 'CHARACTER_ACCOUNT_CONFLICT';
end $$;

-- New owner RPC wraps the proven v1 RPC in the SAME transaction. No duplicate wallet or quota logic.
-- Omitted story field preserves an existing link. Explicit null removes it.
create or replace function public.author_character_action_v2(
 p_user_id text,p_action text,p_id uuid default null,p_request_id uuid default null,
 p_payload jsonb default null,p_search text default '',p_page integer default 1,p_limit integer default 20,
 p_related_story_set boolean default false,p_related_story_id text default null
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_author text; v_existing uuid; v_result jsonb; v_id uuid; v_link text; v_items jsonb;
begin
 if p_action is null or p_action not in ('list','create','update','delete') then raise exception 'CHARACTER_INVALID_ACTION'; end if;
 select id::text into strict v_author from public.author_pages where user_id::text=p_user_id and status='active';
 insert into public.author_character_quotas(author_id) values(v_author) on conflict do nothing;
 -- Same per-author lock used by v1 and slot purchases.
 perform 1 from public.author_character_quotas where author_id=v_author for update;
 if p_action='create' then
  select id into v_existing from public.author_registered_characters where author_id=v_author and create_request_id=p_request_id;
 end if;
 if p_action in ('create','update') and coalesce(p_related_story_set,false) and v_existing is null and p_related_story_id is not null then
  if p_related_story_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' or not exists(
   select 1 from public.stories s where s.id::text=lower(p_related_story_id) and s.author_id::text=v_author and s.status='published' and s.deleted_at is null
  ) then raise exception 'CHARACTER_INVALID_RELATED_STORY'; end if;
 end if;
 v_result:=public.author_character_action_v1(p_user_id,p_action,p_id,p_request_id,p_payload,p_search,p_page,p_limit);
 if p_action='list' then
  select coalesce(jsonb_agg(x.item||jsonb_build_object('related_story_id',c.related_story_id) order by x.ord),'[]'::jsonb)
  into v_items from jsonb_array_elements(v_result->'items') with ordinality x(item,ord)
  join public.author_registered_characters c on c.id=(x.item->>'id')::uuid and c.author_id=v_author;
  return jsonb_set(v_result,'{items}',v_items);
 elsif p_action='delete' then
  update public.author_registered_characters set related_story_id=null where id=p_id and author_id=v_author and deleted_at is not null;
  return v_result;
 end if;
 v_id:=(v_result->'character'->>'id')::uuid;
 if coalesce(p_related_story_set,false) and v_existing is null then
  update public.author_registered_characters set related_story_id=lower(p_related_story_id) where id=v_id and author_id=v_author and deleted_at is null;
 end if;
 select related_story_id into strict v_link from public.author_registered_characters where id=v_id and author_id=v_author and deleted_at is null;
 return jsonb_set(v_result,'{character}',(v_result->'character')||jsonb_build_object('related_story_id',v_link));
exception when no_data_found then raise exception 'CHARACTER_AUTHOR_REQUIRED'; when too_many_rows then raise exception 'CHARACTER_ACCOUNT_CONFLICT';
end $$;
revoke all on function public.author_character_story_choices_v1(text,text,integer) from public,anon,authenticated;
revoke all on function public.author_character_action_v2(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text) from public,anon,authenticated;
grant execute on function public.author_character_story_choices_v1(text,text,integer) to service_role;
grant execute on function public.author_character_action_v2(text,text,uuid,uuid,jsonb,text,integer,integer,boolean,text) to service_role;
commit;
