begin;

create or replace function public.telegram_promotion_v2_render_update_caption(p_payload jsonb,p_up integer,p_new boolean,p_end boolean,p_revision integer)
returns jsonb language plpgsql immutable strict security invoker set search_path='' as $$
declare
  v_base text:=p_payload->>'v2_base_caption';
  v_base_entities jsonb:=coalesce(p_payload->'v2_base_entities',p_payload->'caption_entities','[]'::jsonb);
  v_entities jsonb:='[]'::jsonb;
  v_header text;
  v_new_header text;
  v_break integer;
  v_second integer;
  v_insert integer;
  v_header_units integer;
  v_insert_units integer;
  v_header_delta integer;
  v_marker text;
  v_marker_units integer;
  v_caption text;
  v_entity jsonb;
  v_offset integer;
  v_length integer;
  v_result jsonb;
begin
  if v_base is null or p_up<0 or p_revision<1 or jsonb_typeof(v_base_entities)<>'array' then raise exception 'INVALID_UPDATE_CAPTION_BASE'; end if;
  v_break:=strpos(v_base,E'\n\n');
  if v_break=0 then raise exception 'UPDATE_CAPTION_HEADER_MISSING';end if;
  v_header:=left(v_base,v_break-1);
  v_new_header:=regexp_replace(v_header,'^(🆕 New Story|✅ Just Completed)','🔔 Update Today');
  if v_new_header not like '🔔 Update Today%' then raise exception 'UNKNOWN_UPDATE_CAPTION_HEADER';end if;
  v_second:=strpos(substr(v_base,v_break+2),E'\n\n');
  v_insert:=case when v_second=0 then length(v_base)+1 else v_break+1+v_second end;
  v_header_units:=public.telegram_promotion_v2_utf16_length(v_header);
  v_insert_units:=public.telegram_promotion_v2_utf16_length(left(v_base,v_insert-1));
  v_header_delta:=public.telegram_promotion_v2_utf16_length(v_new_header)-v_header_units;
  v_marker:=concat_ws(' · ',case when p_new then 'New' end,case when p_up>0 then 'UP +'||p_up::text end,case when p_end then 'End' end);
  if v_marker<>'' then v_marker:=E'\n'||v_marker;end if;
  v_marker_units:=public.telegram_promotion_v2_utf16_length(v_marker);
  v_caption:=v_new_header||substr(v_base,v_break,v_insert-v_break)||v_marker||substr(v_base,v_insert);
  if public.telegram_promotion_v2_utf16_length(v_caption)>1000 then raise exception 'UPDATE_CAPTION_RESERVE_EXCEEDED';end if;
  for v_entity in select value from jsonb_array_elements(v_base_entities) loop
    v_offset:=(v_entity->>'offset')::integer;
    v_length:=(v_entity->>'length')::integer;
    if v_offset is null or v_length is null or v_offset<0 or v_length<1 or v_offset+v_length>public.telegram_promotion_v2_utf16_length(v_base) then raise exception 'INVALID_UPDATE_CAPTION_ENTITY';end if;
    if (v_header_delta<>0 and v_offset<v_header_units) or (v_marker_units>0 and v_offset<v_insert_units and v_offset+v_length>v_insert_units) then raise exception 'UPDATE_CAPTION_ENTITY_OVERLAP';end if;
    v_entities:=v_entities||jsonb_build_array(jsonb_set(v_entity,'{offset}',to_jsonb(v_offset+case when v_offset>=v_header_units then v_header_delta else 0 end+case when v_offset>=v_insert_units then v_marker_units else 0 end)));
  end loop;
  v_result:=p_payload||jsonb_build_object('caption',v_caption,'caption_entities',v_entities,'v2_base_entities',v_base_entities,'v2_revision',p_revision,'v2_ui_end',p_end);
  if jsonb_typeof(v_result->'media')='array' then
    v_result:=jsonb_set(v_result,'{media,0,caption}',to_jsonb(v_caption));
    v_result:=jsonb_set(v_result,'{media,0,caption_entities}',v_entities);
  end if;
  return v_result;
end;
$$;

create or replace function public.telegram_promotion_v2_render_group_caption(p_queue_id uuid,p_payload jsonb,p_up integer,p_revision integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  v_group public.telegram_promotion_v2_update_groups%rowtype;
  v_last uuid;
  v_first_context jsonb;
  v_last_context jsonb;
begin
  select * into strict v_group from public.telegram_promotion_v2_update_groups where queue_id=p_queue_id;
  select e.episode_id into v_last from public.telegram_promotion_v2_update_episodes e where e.language=v_group.language and e.story_id=v_group.story_id and e.local_day=v_group.local_day and e.group_no=v_group.group_no order by e.first_published_at desc,e.episode_id desc limit 1;
  v_first_context:=public.telegram_promotion_v2_story_status(v_group.story_id,v_group.first_episode_id);
  v_last_context:=public.telegram_promotion_v2_story_status(v_group.story_id,v_last);
  return public.telegram_promotion_v2_render_update_caption(p_payload,p_up,coalesce((v_first_context->>'firstEpisode')::boolean,false),coalesce((v_last_context->>'justCompleted')::boolean,false),p_revision);
end;
$$;

create or replace function public.telegram_promotion_v2_refresh_completion_labels(p_language text)
returns integer language plpgsql security invoker set search_path='' as $$
declare
  v_row record;
  v_count integer;
  v_payload jsonb;
  v_changed integer:=0;
  v_day date:=(now() at time zone 'Asia/Phnom_Penh')::date;
begin
  if p_language is null or p_language not in ('km','en') then raise exception 'Invalid language';end if;
  perform 1 from public.telegram_promotion_settings where language=p_language and enabled for update;
  if not found then return 0;end if;
  for v_row in
    select g.queue_id,g.story_id,g.group_no,g.desired_revision,q.payload,q.status
    from public.telegram_promotion_v2_story_completion c
    join public.telegram_promotion_v2_update_groups g on g.story_id=c.story_id and g.language=p_language and g.local_day=v_day
    join public.telegram_promotion_queue q on q.id=g.queue_id
    join public.stories s on s.id=g.story_id
    join public.episodes e on e.id=g.first_episode_id and e.story_id=s.id
    join public.shadow_reader_visible_stories_v1 v on v.id=s.id
    join public.author_pages a on a.id=s.author_id and a.status='active'
    where c.completed_at>=v_day::timestamp at time zone 'Asia/Phnom_Penh' and c.completed_at<=now()
      and lower(s.story_status)='completed' and s.status='published' and s.deleted_at is null and s.is_adult is not true
      and e.status='published' and e.deleted_at is null and e.is_adult is not true
      and coalesce(s.admin_visibility_status,'active') in ('','active') and coalesce(s.ranking_visibility_status,'visible')='visible' and coalesce(a.ranking_visibility_status,'visible')='visible'
      and (s.is_shadow_exclusive is not true or s.exclusive_status='approved')
      and q.status in ('ready','sent') and q.payload ? 'v2_base_caption' and coalesce(q.payload->>'v2_ui_end','false')<>'true'
      and (g.edit_lease_until is null or g.edit_lease_until<=now())
      and exists(select 1 from public.telegram_promotion_v2_update_episodes u where u.language=g.language and u.story_id=g.story_id and u.local_day=g.local_day and u.group_no=g.group_no and (public.telegram_promotion_v2_story_status(g.story_id,u.episode_id)->>'justCompleted')::boolean is true)
    order by c.completed_at,g.queue_id limit 5
  loop
    select count(*)::integer into v_count from public.telegram_promotion_v2_update_episodes u where u.language=p_language and u.story_id=v_row.story_id and u.local_day=v_day and u.group_no<=v_row.group_no;
    v_payload:=public.telegram_promotion_v2_render_group_caption(v_row.queue_id,v_row.payload,greatest(0,v_count-1),v_row.desired_revision+1);
    if v_payload->>'v2_ui_end'<>'true' then continue;end if;
    update public.telegram_promotion_queue set payload=v_payload,updated_at=now() where id=v_row.queue_id;
    update public.telegram_promotion_v2_update_groups set desired_revision=desired_revision+1,next_edit_at=case when v_row.status='sent' then now() else next_edit_at end,edit_attempts=0,last_edit_error=null,updated_at=now() where queue_id=v_row.queue_id;
    v_changed:=v_changed+1;
  end loop;
  return v_changed;
end;
$$;

create or replace function public.telegram_promotion_v2_completion_cycle(p_language text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_revised integer;
begin
  v_revised:=public.telegram_promotion_v2_refresh_completion_labels(p_language);
  return jsonb_build_object('revised',v_revised,'rows',public.telegram_promotion_v2_completion_due(p_language));
end;
$$;

revoke all on function public.telegram_promotion_v2_completion_cycle(text) from public,anon,authenticated;
grant execute on function public.telegram_promotion_v2_completion_cycle(text) to service_role;

revoke all on function public.telegram_promotion_v2_render_update_caption(jsonb,integer,boolean,boolean,integer),public.telegram_promotion_v2_render_group_caption(uuid,jsonb,integer,integer),public.telegram_promotion_v2_refresh_completion_labels(text) from public,anon,authenticated;
grant execute on function public.telegram_promotion_v2_render_update_caption(jsonb,integer,boolean,boolean,integer),public.telegram_promotion_v2_render_group_caption(uuid,jsonb,integer,integer),public.telegram_promotion_v2_refresh_completion_labels(text) to service_role;

create or replace function public.telegram_promotion_v2_enqueue_update(p_language text,p_episode_id uuid,p_payload jsonb default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_settings public.telegram_promotion_settings%rowtype;
  v_event public.telegram_promotion_events%rowtype;
  v_group public.telegram_promotion_v2_update_groups%rowtype;
  v_day date;
  v_no smallint;
  v_queue uuid;
  v_row record;
  v_payload jsonb;
  v_count integer;
begin
  if p_language is null or p_language not in ('km','en') or p_episode_id is null then raise exception 'Invalid update event'; end if;
  select * into v_settings from public.telegram_promotion_settings where language=p_language for update;
  if not found or not v_settings.enabled or v_settings.channel_id is null then return jsonb_build_object('state','disabled'); end if;
  select * into v_event from public.telegram_promotion_events where language=p_language and episode_id=p_episode_id for update;
  if not found then return jsonb_build_object('state','missing_event'); end if;
  select g.queue_id into v_queue from public.telegram_promotion_v2_update_episodes e join public.telegram_promotion_v2_update_groups g using(language,story_id,local_day,group_no) where e.language=p_language and e.episode_id=p_episode_id;
  if found then
    update public.telegram_promotion_events set state='queued',last_error=null,updated_at=now() where language=p_language and episode_id=p_episode_id and state='pending';
    return jsonb_build_object('state','existing','queueId',v_queue);
  end if;
  select id into v_queue from public.telegram_promotion_queue where language=p_language and kind='update' and episode_id=p_episode_id;
  if found then
    update public.telegram_promotion_events set state='queued',updated_at=now(),last_error=null where language=p_language and episode_id=p_episode_id and state='pending';
    return jsonb_build_object('state','legacy_existing','queueId',v_queue);
  end if;
  if v_event.state<>'pending' or v_event.due_at>now() or v_event.first_published_at>now() then return jsonb_build_object('state','not_due'); end if;
  if not exists(select 1 from public.stories s join public.episodes e on e.story_id=s.id join public.shadow_reader_visible_stories_v1 v on v.id=s.id join public.author_pages a on a.id=s.author_id and a.status='active' where s.id=v_event.story_id and e.id=p_episode_id and public.telegram_promotion_language_v1(s.story_language)=p_language and s.status='published' and s.deleted_at is null and e.status='published' and e.deleted_at is null and e.first_published_at=v_event.first_published_at and (e.published_at is null or e.published_at<=now()) and (e.scheduled_at is null or e.scheduled_at<=now()) and coalesce(s.admin_visibility_status,'active') in ('','active') and coalesce(s.ranking_visibility_status,'visible')='visible' and coalesce(a.ranking_visibility_status,'visible')='visible' and (s.is_shadow_exclusive is not true or s.exclusive_status='approved')) then return jsonb_build_object('state','ineligible'); end if;
  v_day:=(v_event.first_published_at at time zone 'Asia/Phnom_Penh')::date;
  perform public.telegram_promotion_v2_import_legacy_day(p_language,v_event.story_id,v_day);
  select * into v_group from public.telegram_promotion_v2_update_groups where language=p_language and story_id=v_event.story_id and local_day=v_day order by group_no desc limit 1;
  if not found or (v_group.group_no<3 and v_event.first_published_at>=v_group.first_published_at+interval '1 hour') then
    v_no:=coalesce(v_group.group_no,0)+1;
    if p_payload is null then return jsonb_build_object('state','needs_payload'); end if;
    if jsonb_typeof(p_payload) is distinct from 'object' or jsonb_typeof(p_payload->'caption') is distinct from 'string' or length(p_payload->>'caption')>960 or jsonb_typeof(p_payload->'photo') is distinct from 'string' or jsonb_typeof(p_payload->'reply_markup') is distinct from 'object' then raise exception 'Invalid update payload'; end if;
    if p_payload ? 'media' then
      if jsonb_typeof(p_payload->'media') is distinct from 'array' then raise exception 'Invalid update album'; end if;
      if jsonb_array_length(p_payload->'media') not between 3 and 5 or (p_payload->'media'->0->>'caption') is distinct from (p_payload->>'caption') then raise exception 'Invalid update album'; end if;
    end if;
    v_payload:=p_payload||jsonb_build_object('v2_base_caption',p_payload->>'caption','v2_base_entities',coalesce(p_payload->'caption_entities','[]'::jsonb),'v2_revision',1);
    insert into public.telegram_promotion_queue(language,job_key,kind,story_id,episode_id,author_id,payload,due_at)
    select p_language,'update:'||p_episode_id::text,'update',s.id,p_episode_id,s.author_id,v_payload,now() from public.stories s where s.id=v_event.story_id returning id into v_queue;
    insert into public.telegram_promotion_v2_message_meta(queue_id,post_type) values(v_queue,'update');
    insert into public.telegram_promotion_v2_update_groups(language,story_id,local_day,group_no,queue_id,first_episode_id,first_published_at) values(p_language,v_event.story_id,v_day,v_no,v_queue,p_episode_id,v_event.first_published_at);
  else
    select * into v_group from public.telegram_promotion_v2_update_groups where language=p_language and story_id=v_event.story_id and local_day=v_day order by case when first_published_at<=v_event.first_published_at then 0 else 1 end,case when first_published_at<=v_event.first_published_at then group_no end desc,group_no asc limit 1;
    if exists(select 1 from public.telegram_promotion_queue q where q.id=v_group.queue_id and q.payload->>'v2_legacy_imported'='true') and not exists(
      select 1 from public.stories s join public.episodes e on e.story_id=s.id join public.shadow_reader_visible_stories_v1 v on v.id=s.id join public.author_pages a on a.id=s.author_id and a.status='active'
      where s.id=v_event.story_id and e.id=v_group.first_episode_id and s.status='published' and s.deleted_at is null and s.is_adult is not true and e.status='published' and e.deleted_at is null and e.is_adult is not true and coalesce(s.admin_visibility_status,'active') in ('','active') and coalesce(s.ranking_visibility_status,'visible')='visible' and coalesce(a.ranking_visibility_status,'visible')='visible' and (s.is_shadow_exclusive is not true or s.exclusive_status='approved')
    ) then raise exception 'LEGACY_ANCHOR_NO_LONGER_PUBLIC: review before editing'; end if;
    v_no:=v_group.group_no;
    v_queue:=v_group.queue_id;
  end if;
  insert into public.telegram_promotion_v2_update_episodes(language,episode_id,story_id,local_day,group_no,first_published_at) values(p_language,p_episode_id,v_event.story_id,v_day,v_no,v_event.first_published_at);
  for v_row in select g.queue_id,g.group_no,g.desired_revision,q.payload,q.status from public.telegram_promotion_v2_update_groups g join public.telegram_promotion_queue q on q.id=g.queue_id where g.language=p_language and g.story_id=v_event.story_id and g.local_day=v_day and g.group_no>=v_no order by g.group_no loop
    select count(*)::integer into v_count from public.telegram_promotion_v2_update_episodes e where e.language=p_language and e.story_id=v_event.story_id and e.local_day=v_day and e.group_no<=v_row.group_no;
    v_payload:=public.telegram_promotion_v2_render_group_caption(v_row.queue_id,v_row.payload,v_count-1,v_row.desired_revision+1);
    update public.telegram_promotion_queue set payload=v_payload,updated_at=now() where id=v_row.queue_id;
    update public.telegram_promotion_v2_update_groups set desired_revision=desired_revision+1,next_edit_at=case when v_row.status='sent' then now() else next_edit_at end,edit_attempts=case when edit_lease_until is null or edit_lease_until<=now() then 0 else edit_attempts end,last_edit_error=null,updated_at=now() where queue_id=v_row.queue_id;
  end loop;
  update public.telegram_promotion_events set state='queued',attempts=attempts+1,last_error=null,updated_at=now() where language=p_language and episode_id=p_episode_id;
  return jsonb_build_object('state','queued','queueId',v_queue,'groupNo',v_no);
end;
$$;

revoke all on function public.telegram_promotion_v2_enqueue_update(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.telegram_promotion_v2_enqueue_update(text,uuid,jsonb) to service_role;

do $$
declare
  v_header text:='🆕 New Story · Novel';
  v_title text:='រឿង 🌙';
  v_ep text:='ភាគ ១';
  v_link text:='📖 អានរឿងបន្ត';
  v_base text;
  v_payload jsonb;
  v_out jsonb;
  v_expected text;
  v_link_offset integer;
begin
  v_base:=v_header||E'\n\n'||v_title||E'\n'||v_ep||E'\n\n✍️ Author\n\n'||v_link;
  v_payload:=jsonb_build_object('v2_base_caption',v_base,'caption',v_base,'caption_entities',jsonb_build_array(jsonb_build_object('type','bold','offset',public.telegram_promotion_v2_utf16_length(v_header)+2,'length',public.telegram_promotion_v2_utf16_length(v_title)),jsonb_build_object('type','text_link','offset',public.telegram_promotion_v2_utf16_length(v_base)-public.telegram_promotion_v2_utf16_length(v_link),'length',public.telegram_promotion_v2_utf16_length(v_link),'url','https://www.shadowerabook.site')));
  v_out:=public.telegram_promotion_v2_render_update_caption(v_payload,15,true,true,2);
  v_expected:='🔔 Update Today · Novel'||E'\n\n'||v_title||E'\n'||v_ep||E'\nNew · UP +15 · End\n\n✍️ Author\n\n'||v_link;
  if v_out->>'caption' is distinct from v_expected then raise exception 'CAPTION_UI_TEST_FAILED';end if;
  v_link_offset:=public.telegram_promotion_v2_utf16_length(v_expected)-public.telegram_promotion_v2_utf16_length(v_link);
  if (v_out->'caption_entities'->1->>'offset')::integer<>v_link_offset then raise exception 'CAPTION_LINK_OFFSET_TEST_FAILED';end if;
  v_out:=public.telegram_promotion_v2_render_update_caption(v_out,16,true,true,3);
  if v_out->>'caption' is distinct from replace(v_expected,'UP +15','UP +16') then raise exception 'CAPTION_REPEAT_TEST_FAILED';end if;
end;
$$;

commit;
