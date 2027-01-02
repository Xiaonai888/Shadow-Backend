begin;
-- Update Today is driven by a newly published episode, not recommendation activity.
-- Preserve visibility, adult-content, publication and preview restrictions.
do $migration$
declare
  original text;
  revised text;
  old_author text := 'and (lower(s.story_status)=''completed'' or r.last_activity_at between now()-interval ''30 days'' and now())';
  new_author text := 'and (p_topic=''update'' or lower(s.story_status)=''completed'' or r.last_activity_at between now()-interval ''30 days'' and now())';
  old_episode text := 'and (lower(s.story_status)=''completed'' or x.last_episode_published_at between now()-interval ''30 days'' and now())';
  new_episode text := 'and (p_topic=''update'' or lower(s.story_status)=''completed'' or x.last_episode_published_at between now()-interval ''30 days'' and now())';
begin
  original := pg_get_functiondef('public.social_promotion_fresh_candidate_v4(uuid,uuid,text,boolean)'::regprocedure);
  if strpos(original,new_author)>0 and strpos(original,new_episode)>0 then return; end if;
  if strpos(original,old_author)=0 or strpos(original,old_episode)=0 then
    raise exception 'Unexpected fresh candidate definition; migration stopped';
  end if;
  revised := replace(replace(original,old_author,new_author),old_episode,new_episode);
  execute revised;
end;
$migration$;
commit;
