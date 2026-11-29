begin;

create or replace function public.author_auto_post_admin_action_v1(p_admin text,p_author uuid,p_request uuid,p_action text,p_reason text,p_connection uuid default null,p_until timestamptz default null,p_delta integer default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare prior public.author_auto_post_admin_actions%rowtype; meta jsonb; balance bigint;
begin
 if p_admin is null or char_length(trim(p_admin)) not between 1 and 128 or p_author is null or p_request is null or p_action is null or p_action not in ('suspend','resume','disconnect','pause_platform','resume_platform','adjust_credit') or p_reason is null or char_length(trim(p_reason)) not between 1 and 500 then return jsonb_build_object('state','invalid'); end if;
 if (p_action in ('disconnect','pause_platform','resume_platform'))<>(p_connection is not null) or (p_until is not null and p_action<>'suspend') or (p_action='adjust_credit')<>(p_delta is not null) or (p_delta is not null and (p_delta=0 or p_delta not between -1000000 and 1000000)) then return jsonb_build_object('state','invalid'); end if;
 meta:=jsonb_build_object('connection_id',p_connection,'until',p_until,'delta',p_delta);
 perform pg_advisory_xact_lock(hashtextextended('author_auto_post:'||p_author::text,0));
 select * into prior from public.author_auto_post_admin_actions where id=p_request;
 if found then
  if prior.author_id=p_author and prior.admin_id=p_admin and prior.action=p_action and prior.reason=trim(p_reason) and prior.details=meta then return jsonb_build_object('state','ok','duplicate',true); end if;
  return jsonb_build_object('state','conflict');
 end if;
 if not exists(select 1 from public.author_pages where id=p_author) then return jsonb_build_object('state','not_found'); end if;
 if p_until is not null and p_until<=clock_timestamp() then return jsonb_build_object('state','invalid'); end if;
 if p_action='suspend' then
  insert into public.author_auto_post_settings(author_id,suspended_at,suspended_until,suspension_reason,updated_at) values(p_author,clock_timestamp(),p_until,trim(p_reason),clock_timestamp())
  on conflict(author_id) do update set suspended_at=excluded.suspended_at,suspended_until=excluded.suspended_until,suspension_reason=excluded.suspension_reason,updated_at=excluded.updated_at;
 elsif p_action='resume' then
  update public.author_auto_post_settings set suspended_at=null,suspended_until=null,suspension_reason=null,updated_at=clock_timestamp() where author_id=p_author and suspended_at is not null;
 elsif p_action in ('disconnect','pause_platform','resume_platform') then
  if p_action='disconnect' then
   update public.social_media_connections set status='revoked',token_ciphertext=null,token_expires_at=null,oauth_refresh_after=null,updated_at=clock_timestamp() where id=p_connection and owner_type='author' and owner_id=p_author::text and status<>'revoked';
  else
   update public.social_media_connections set author_admin_paused=(p_action='pause_platform'),updated_at=clock_timestamp() where id=p_connection and owner_type='author' and owner_id=p_author::text and status<>'revoked';
  end if;
  if not found then return jsonb_build_object('state','not_found'); end if;
 else
  insert into public.author_auto_post_credit_balances(author_id) values(p_author) on conflict do nothing;
  update public.author_auto_post_credit_balances set available=available+p_delta,updated_at=clock_timestamp() where author_id=p_author and available+p_delta>=0 returning available into balance;
  if not found then return jsonb_build_object('state','insufficient_credit'); end if;
  insert into public.author_auto_post_credit_ledger(author_id,operation_key,operation,credit_delta,credit_source) values(p_author,'admin:'||p_request::text,'adjustment',p_delta,'purchased');
 end if;
 insert into public.author_auto_post_admin_actions(id,author_id,admin_id,action,reason,details) values(p_request,p_author,p_admin,p_action,trim(p_reason),meta);
 return jsonb_build_object('state','ok','duplicate',false,'available',balance);
end;
$$;
revoke all on function public.author_auto_post_admin_action_v1(text,uuid,uuid,text,text,uuid,timestamptz,integer) from public,anon,authenticated;
grant execute on function public.author_auto_post_admin_action_v1(text,uuid,uuid,text,text,uuid,timestamptz,integer) to service_role;
commit;
