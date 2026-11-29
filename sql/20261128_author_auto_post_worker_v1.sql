begin;

create or replace function public.author_auto_post_settle_v1(p_group uuid)
returns text language plpgsql security invoker set search_path='' as $$
declare g public.author_auto_post_groups%rowtype; n int; sent int; uncertain int; pending int; failed_count int; final_state text;
begin
 select * into g from public.author_auto_post_groups where id=p_group for update;
 if not found then raise exception 'AUTHOR_AUTO_POST_GROUP_NOT_FOUND'; end if;
 select count(*),count(*) filter(where status='published'),count(*) filter(where status='needs_review'),count(*) filter(where status in ('queued','publishing')),count(*) filter(where status='failed')
 into n,sent,uncertain,pending,failed_count from public.author_auto_post_deliveries where group_id=g.id;
 if n=0 or pending>0 then raise exception 'AUTHOR_AUTO_POST_DELIVERIES_PENDING'; end if;
 final_state:=case when uncertain>0 then 'needs_review' when sent=n then 'published' when sent>0 then 'partial' when failed_count>0 then 'failed' else 'cancelled' end;
 if g.credit_state='reserved' and (sent>0 or uncertain=0) then
  if g.credit_source='weekly' then
   update public.author_auto_post_weekly_usage set reserved=reserved-1,used=used+case when sent>0 then 1 else 0 end where author_id=g.author_id and week_start=g.week_start and reserved>0;
  else
   update public.author_auto_post_credit_balances set reserved=reserved-1,available=available+case when sent=0 then 1 else 0 end,updated_at=clock_timestamp() where author_id=g.author_id and reserved>0;
  end if;
  if not found then raise exception 'AUTHOR_AUTO_POST_RESERVATION_MISSING'; end if;
  if sent>0 then
   insert into public.author_auto_post_credit_ledger(author_id,operation_key,operation,credit_delta,group_id,credit_source) values(g.author_id,'charge:'||g.id::text,'charge',-1,g.id,g.credit_source);
  end if;
  update public.author_auto_post_groups set credit_state=case when sent>0 then 'charged' else 'released' end where id=g.id;
 end if;
 update public.author_auto_post_groups set status=final_state,finished_at=clock_timestamp() where id=g.id;
 return final_state;
end;
$$;

create or replace function public.author_auto_post_claim_v1()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare g public.author_auto_post_groups%rowtype; payload jsonb; targets jsonb; picked_author uuid; picked_id uuid; claim_key uuid;
begin
 select id,author_id into picked_id,picked_author from public.author_auto_post_groups where status='queued' and scheduled_at<=now() order by scheduled_at,id limit 1;
 if not found then return jsonb_build_object('state','idle'); end if;
 if not pg_try_advisory_xact_lock(hashtextextended('author_auto_post:'||picked_author::text,0)) then return jsonb_build_object('state','busy'); end if;
 select * into g from public.author_auto_post_groups where id=picked_id and status='queued' for update skip locked;
 if not found then return jsonb_build_object('state','busy'); end if;
 if not exists(select 1 from public.author_auto_post_system where id=true and enabled) or not exists(select 1 from public.author_auto_post_settings where author_id=g.author_id and updated_at=g.settings_revision) or not public.author_auto_post_eligible_v1(g.author_id,g.story_id,g.episode_id,g.posting_mode,g.scheduled_at) then
  update public.author_auto_post_deliveries set status='cancelled',error_code='AUTHOR_AUTO_POST_CONTEXT_CHANGED',updated_at=clock_timestamp() where group_id=g.id and status='queued';
  perform public.author_auto_post_settle_v1(g.id);
  return jsonb_build_object('state','cancelled','group_id',g.id);
 end if;
 update public.author_auto_post_deliveries d set status='cancelled',error_code='AUTHOR_AUTO_POST_CONNECTION_UNAVAILABLE',updated_at=clock_timestamp()
 where d.group_id=g.id and d.status='queued' and not exists(select 1 from public.social_media_connections c cross join public.author_auto_post_system sys where sys.id=true and c.id=d.connection_id and c.owner_type='author' and c.owner_id=g.author_id::text and c.platform=d.platform and c.platform=any(sys.enabled_platforms) and c.status='connected' and not c.author_paused and not c.author_admin_paused and c.token_ciphertext is not null and (c.token_expires_at is null or c.token_expires_at>now()));
 select jsonb_agg(jsonb_build_object('platform',d.platform,'connection_id',c.id,'external_id',c.external_id,'token_ciphertext',c.token_ciphertext,'connection_revision',c.updated_at) order by d.platform) into targets
 from public.author_auto_post_deliveries d join public.social_media_connections c on c.id=d.connection_id and c.owner_type='author' and c.owner_id=g.author_id::text and c.platform=d.platform where d.group_id=g.id and d.status='queued';
 if targets is null then
  perform public.author_auto_post_settle_v1(g.id);
  return jsonb_build_object('state','cancelled','group_id',g.id);
 end if;
 select jsonb_build_object('story',jsonb_build_object('id',s.id,'title',s.title,'story_type',s.story_type,'story_language',s.story_language,'cover_url',s.cover_url),
 'episode',jsonb_build_object('id',e.id,'title',e.title,'episode_number',e.episode_number,'content',case when lower(coalesce(s.story_type,'novel'))<>'manga' and octet_length(e.content::text)<=1000000 then to_jsonb(e.content) else null end)) into payload
 from public.stories s join public.episodes e on e.story_id=s.id where s.id=g.story_id and e.id=g.episode_id and s.author_id=g.author_id;
 if payload is null then
  update public.author_auto_post_deliveries set status='cancelled',error_code='AUTHOR_AUTO_POST_CONTENT_UNAVAILABLE',updated_at=clock_timestamp() where group_id=g.id and status='queued';
  perform public.author_auto_post_settle_v1(g.id);
  return jsonb_build_object('state','cancelled','group_id',g.id);
 end if;
 claim_key:=gen_random_uuid();
 update public.author_auto_post_groups set status='publishing',claim_id=claim_key,claimed_at=clock_timestamp() where id=g.id;
 update public.author_auto_post_deliveries set status='publishing',attempts=attempts+1,updated_at=clock_timestamp() where group_id=g.id and status='queued';
 return jsonb_build_object('state','claimed','group',to_jsonb(g)||jsonb_build_object('claim_id',claim_key,'status','publishing'),'content',payload,'targets',targets);
end;
$$;

create or replace function public.author_auto_post_finish_v1(p_group uuid,p_claim uuid,p_results jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare g public.author_auto_post_groups%rowtype; final_state text; expected int; picked_author uuid;
begin
 if p_group is null or p_claim is null or p_results is null or jsonb_typeof(p_results)<>'array' then return jsonb_build_object('state','invalid'); end if;
 if jsonb_array_length(p_results) not between 1 and 5 then return jsonb_build_object('state','invalid'); end if;
 select author_id into picked_author from public.author_auto_post_groups where id=p_group;
 if not found then return jsonb_build_object('state','claim_lost'); end if;
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||picked_author::text,0));
 select * into g from public.author_auto_post_groups where id=p_group and claim_id=p_claim for update;
 if not found then return jsonb_build_object('state','claim_lost'); end if;
 if g.status<>'publishing' then return jsonb_build_object('state','already_finished','group_status',g.status); end if;
 if exists(select 1 from jsonb_array_elements(p_results) x where jsonb_typeof(x)<>'object') then return jsonb_build_object('state','invalid'); end if;
 if exists(select 1 from jsonb_to_recordset(p_results) x(platform text,status text,external_post_id text,error_code text)
 where platform is null or platform not in ('telegram','facebook','instagram','tiktok','threads') or status is null or status not in ('published','failed','cancelled','needs_review')
 or (status='published' and (external_post_id is null or char_length(external_post_id) not between 1 and 300 or error_code is not null))
 or (status<>'published' and (external_post_id is not null or error_code is null or error_code !~ '^[A-Z0-9_]{1,100}$'))) then return jsonb_build_object('state','invalid'); end if;
 select count(*) into expected from public.author_auto_post_deliveries where group_id=g.id and status='publishing';
 if expected<>jsonb_array_length(p_results) or expected<>(select count(distinct x.platform) from jsonb_to_recordset(p_results) x(platform text)) or exists(select 1 from jsonb_to_recordset(p_results) x(platform text) where not exists(select 1 from public.author_auto_post_deliveries d where d.group_id=g.id and d.status='publishing' and d.platform=x.platform)) then return jsonb_build_object('state','invalid'); end if;
 update public.author_auto_post_deliveries d set status=x.status,external_post_id=x.external_post_id,error_code=x.error_code,updated_at=clock_timestamp() from jsonb_to_recordset(p_results) x(platform text,status text,external_post_id text,error_code text) where d.group_id=g.id and d.platform=x.platform and d.status='publishing';
 final_state:=public.author_auto_post_settle_v1(g.id);
 return jsonb_build_object('state','ok','group_status',final_state);
end;
$$;

create or replace function public.author_auto_post_expire_claim_v1()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare g public.author_auto_post_groups%rowtype; picked_id uuid; picked_author uuid;
begin
 select id,author_id into picked_id,picked_author from public.author_auto_post_groups where status='publishing' and claimed_at<now()-interval '30 minutes' order by claimed_at,id limit 1;
 if not found then return jsonb_build_object('state','idle'); end if;
 if not pg_try_advisory_xact_lock(hashtextextended('author_auto_post:'||picked_author::text,0)) then return jsonb_build_object('state','busy'); end if;
 select * into g from public.author_auto_post_groups where id=picked_id and status='publishing' and claimed_at<now()-interval '30 minutes' for update skip locked;
 if not found then return jsonb_build_object('state','busy'); end if;
 update public.author_auto_post_deliveries set status='needs_review',error_code='AUTHOR_AUTO_POST_OUTCOME_UNKNOWN',updated_at=clock_timestamp() where group_id=g.id and status='publishing';
 perform public.author_auto_post_settle_v1(g.id);
 return jsonb_build_object('state','needs_review','group_id',g.id);
end;
$$;

revoke all on function public.author_auto_post_settle_v1(uuid),public.author_auto_post_claim_v1(),public.author_auto_post_finish_v1(uuid,uuid,jsonb),public.author_auto_post_expire_claim_v1() from public,anon,authenticated;
grant execute on function public.author_auto_post_settle_v1(uuid),public.author_auto_post_claim_v1(),public.author_auto_post_finish_v1(uuid,uuid,jsonb),public.author_auto_post_expire_claim_v1() to service_role;
commit;
