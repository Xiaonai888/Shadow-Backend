begin;
-- Change only the fresh candidate RPC, preserving its grants and safety checks.
do $migration$
declare
  original text;
  revised text;
  old_count text := 'where x.published_episode_count>=5 and (p_topic=''update'' or e.id=x.first_episode_id)';
  new_count text := 'where (case when p_topic=''update'' then x.published_episode_count>=1 else x.published_episode_count>=5 end) and (p_topic=''update'' or e.id=x.first_episode_id)';
begin
  original := pg_get_functiondef('public.social_promotion_fresh_candidate_v4(uuid,uuid,text,boolean)'::regprocedure);
  if strpos(original,new_count)>0 then return; end if;
  if strpos(original,old_count)=0 then
    raise exception 'Unexpected fresh candidate definition; migration stopped';
  end if;
  revised := replace(original,old_count,new_count);
  execute revised;
end;
$migration$;
commit;
