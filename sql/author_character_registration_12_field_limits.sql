-- NEW migration. Run against the existing database BEFORE deploying Backend/Web.
-- Changes only the field-limit tuple list in the installed v1 function.
-- Keeps current function body, privileges, related-story wrapper and existing data.
BEGIN;
DO $migration$
DECLARE
  target regprocedure := to_regprocedure('public.author_character_action_v1(text,text,uuid,uuid,jsonb,text,integer,integer)');
  definition text;
  old_limits constant text := $limits$('name',100),('nickname',100),('gender',60),('age',60),('role',100),('birthday',60),('height',60),('occupation',120),('personality',300),('biography',3000),('relationships',1000),('private_notes',2000)$limits$;
  new_limits constant text := $limits$('name',200),('nickname',150),('gender',100),('age',100),('role',200),('birthday',100),('height',100),('occupation',200),('personality',5000),('biography',10000),('relationships',3000),('private_notes',5000)$limits$;
  occurrences integer;
BEGIN
  IF target IS NULL THEN RAISE EXCEPTION 'CHARACTER_LIMITS: v1 RPC missing; stop and inspect installed schema'; END IF;
  definition := pg_get_functiondef(target);
  IF strpos(definition, new_limits) > 0 AND strpos(definition, old_limits) = 0 THEN
    RAISE NOTICE 'CHARACTER_LIMITS: already applied';
    RETURN;
  END IF;
  occurrences := (length(definition)-length(replace(definition,old_limits,'')))/length(old_limits);
  IF occurrences <> 1 OR strpos(definition,new_limits) > 0 THEN
    RAISE EXCEPTION 'CHARACTER_LIMITS: live RPC differs from reviewed source; no changes applied';
  END IF;
  EXECUTE replace(definition,old_limits,new_limits);
  IF strpos(pg_get_functiondef(target),new_limits)=0 OR strpos(pg_get_functiondef(target),old_limits)>0 THEN
    RAISE EXCEPTION 'CHARACTER_LIMITS: verification failed';
  END IF;
  RAISE NOTICE 'CHARACTER_LIMITS: updated successfully';
END;
$migration$;
COMMIT;
SELECT strpos(pg_get_functiondef('public.author_character_action_v1(text,text,uuid,uuid,jsonb,text,integer,integer)'::regprocedure), $limits$('name',200),('nickname',150),('gender',100),('age',100),('role',200),('birthday',100),('height',100),('occupation',200),('personality',5000),('biography',10000),('relationships',3000),('private_notes',5000)$limits$)>0 AS character_limits_ready;
