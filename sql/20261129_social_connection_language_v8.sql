begin;

alter table public.social_media_connections add column if not exists promotion_language text;
alter table public.social_media_connections drop constraint if exists social_media_connections_promotion_language_v8_check;
alter table public.social_media_connections add constraint social_media_connections_promotion_language_v8_check check (promotion_language is null or promotion_language in ('km','en','zh','ko','ja'));
create index if not exists social_connection_language_v8_idx on public.social_media_connections(platform,promotion_language,created_at desc,id desc) where owner_type='admin' and owner_id='shadow';

create or replace function public.social_connection_language_list_v8(p_platform text default null,p_language text default 'all',p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
  if (p_platform is not null and p_platform not in ('facebook','instagram','threads')) or p_language is null or p_language not in ('all','unassigned','km','en','zh','ko','ja') or p_page is null or p_page not between 1 and 1000 then
    raise exception using errcode='22023',message='SOCIAL_LANGUAGE_LIST_INVALID';
  end if;
  with page_rows as materialized (
    select c.id,c.platform,c.external_id,c.display_name,c.status,c.token_expires_at,c.created_at,c.updated_at,c.promotion_language
    from public.social_media_connections c
    where c.owner_type='admin' and c.owner_id='shadow'
      and (p_platform is null or c.platform=p_platform)
      and (p_language='all' or (p_language='unassigned' and c.promotion_language is null) or c.promotion_language=p_language)
    order by c.created_at desc,c.id desc limit 11 offset ((p_page-1)*10)
  ), visible as (
    select p.*,(select coalesce(jsonb_agg(b.bot_key order by b.bot_key),'[]'::jsonb) from public.social_media_bot_assignments b where b.connection_id=p.id and b.owner_type='admin' and b.owner_id='shadow') as bots
    from (select * from page_rows order by created_at desc,id desc limit 10) p
  )
  select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(v) order by v.created_at desc,v.id desc) from visible v),'[]'::jsonb),'page',p_page,'pageSize',10,'hasMore',(select count(*)>10 from page_rows)) into result;
  return result;
end;
$$;

create or replace function public.social_connection_language_set_v8(p_id uuid,p_language text,p_expected_language text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare prior_language text; rules_count integer:=0; jobs_count integer:=0;
begin
  if p_id is null or (p_language is not null and p_language not in ('km','en','zh','ko','ja')) or (p_expected_language is not null and p_expected_language not in ('km','en','zh','ko','ja')) then
    raise exception using errcode='22023',message='SOCIAL_LANGUAGE_MAPPING_INVALID';
  end if;
  select c.promotion_language into prior_language from public.social_media_connections c where c.id=p_id and c.owner_type='admin' and c.owner_id='shadow' for update;
  if not found then return jsonb_build_object('state','not_found'); end if;
  if prior_language is distinct from p_expected_language then return jsonb_build_object('state','stale'); end if;
  if prior_language is not distinct from p_language then
    return jsonb_build_object('state','unchanged','language',p_language,'disabledRules',0,'cancelledJobs',0);
  end if;
  update public.social_media_connections set promotion_language=p_language where id=p_id and owner_type='admin' and owner_id='shadow';
  update public.social_promotion_rules set enabled=false,updated_at=clock_timestamp()
    where connection_id=p_id and owner_type='admin' and owner_id='shadow' and enabled and (p_language is null or language is distinct from p_language);
  get diagnostics rules_count=row_count;
  update public.social_media_jobs set status='cancelled',finished_at=clock_timestamp(),error_code='SOCIAL_LANGUAGE_MAPPING_CHANGED'
    where connection_id=p_id and owner_type='admin' and owner_id='shadow' and status='queued' and rule_revision is not null and (p_language is null or language is distinct from p_language);
  get diagnostics jobs_count=row_count;
  return jsonb_build_object('state','updated','language',p_language,'disabledRules',rules_count,'cancelledJobs',jobs_count);
end;
$$;

create or replace function public.social_promotion_language_guard_v8()
returns trigger language plpgsql security invoker set search_path='' as $$
declare mapped text;
begin
  if new.owner_type='admin' and new.owner_id='shadow' and new.enabled then
    select c.promotion_language into mapped from public.social_media_connections c where c.id=new.connection_id and c.owner_type='admin' and c.owner_id='shadow' for key share nowait;
    if not found or mapped is null or mapped is distinct from new.language then
      raise exception using errcode='23514',message='SOCIAL_LANGUAGE_MAPPING_REQUIRED';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists social_promotion_language_guard_v8 on public.social_promotion_rules;
create trigger social_promotion_language_guard_v8 before insert or update of enabled,language,connection_id,owner_type,owner_id on public.social_promotion_rules for each row execute function public.social_promotion_language_guard_v8();

revoke all on function public.social_connection_language_list_v8(text,text,integer),public.social_connection_language_set_v8(uuid,text,text),public.social_promotion_language_guard_v8() from public,anon,authenticated;
grant execute on function public.social_connection_language_list_v8(text,text,integer),public.social_connection_language_set_v8(uuid,text,text),public.social_promotion_language_guard_v8() to service_role;
commit;
