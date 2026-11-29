begin;

create function public.shadow_ai_academy_search_grams_v1(p_text text)
returns text[] language sql immutable strict set search_path=pg_catalog as $$
  with normalized as (
    select lower(regexp_replace(normalize(p_text,NFC),'[[:space:]]+',' ','g')) as value
  )
  select coalesce(array_agg(distinct substr(value,i,3) order by substr(value,i,3)),array[]::text[])
  from normalized cross join lateral generate_series(1,greatest(0,char_length(value)-2)) as g(i);
$$;

create table public.shadow_ai_academy_search_chunks (
  source_id uuid not null references public.shadow_ai_academy_sources(id),
  version integer not null,
  chunk_no integer not null check(chunk_no between 1 and 64),
  category text not null,
  language text not null,
  kind text not null check(kind in ('document','qa')),
  title text not null,
  question text,
  body text not null check(char_length(body) between 1 and 1600),
  grams text[] generated always as (public.shadow_ai_academy_search_grams_v1(title||' '||coalesce(question,'')||' '||body)) stored,
  primary key(source_id,chunk_no),
  foreign key(source_id,version) references public.shadow_ai_academy_source_versions(source_id,version)
);
create index shadow_ai_academy_search_chunks_grams_idx on public.shadow_ai_academy_search_chunks using gin(grams);
create index shadow_ai_academy_search_chunks_scope_idx on public.shadow_ai_academy_search_chunks(category,language);
alter table public.shadow_ai_academy_search_chunks enable row level security;
revoke all on public.shadow_ai_academy_search_chunks from public,anon,authenticated,service_role;

create function public.shadow_ai_academy_refresh_search_v1()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
  if not exists(select 1 from public.shadow_ai_academy_sources s where s.id=new.source_id and s.current_version=new.version) then return new; end if;
  delete from public.shadow_ai_academy_search_chunks where source_id=new.source_id;
  if not new.deleted then
    insert into public.shadow_ai_academy_search_chunks(source_id,version,chunk_no,category,language,kind,title,question,body)
      select new.source_id,new.version,c.ordinality::integer,new.category,new.language,s.kind,new.title,new.question,c.value
      from public.shadow_ai_academy_sources s cross join lateral jsonb_array_elements_text(new.chunks) with ordinality as c(value,ordinality)
      where s.id=new.source_id;
  end if;
  return new;
end;
$$;

lock table public.shadow_ai_academy_sources, public.shadow_ai_academy_source_versions in share row exclusive mode;
create trigger shadow_ai_academy_refresh_search_v1 after insert on public.shadow_ai_academy_source_versions for each row execute function public.shadow_ai_academy_refresh_search_v1();

insert into public.shadow_ai_academy_search_chunks(source_id,version,chunk_no,category,language,kind,title,question,body)
select s.id,v.version,c.ordinality::integer,v.category,v.language,s.kind,v.title,v.question,c.value
from public.shadow_ai_academy_sources s join public.shadow_ai_academy_source_versions v on v.source_id=s.id and v.version=s.current_version
cross join lateral jsonb_array_elements_text(v.chunks) with ordinality as c(value,ordinality)
where not v.deleted;

create function public.shadow_ai_academy_search_v1(p_query text,p_language text,p_category text default null,p_limit integer default 5)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
  v_grams text[];
  v_query text;
  v_result jsonb;
begin
  if p_query is null or char_length(trim(p_query)) not between 3 and 160 or p_language is null or p_language not in ('km','en','zh','ko','ja','multi') or (p_category is not null and p_category not in ('communication','reasoning','story','recommendation','support','search','author','language','general','safety','platform','shopping')) or p_limit is null or p_limit not between 1 and 8 then
    raise exception 'Invalid Academy search' using errcode='22023';
  end if;
  v_query:=lower(regexp_replace(normalize(trim(p_query),NFC),'[[:space:]]+',' ','g'));
  v_grams:=public.shadow_ai_academy_search_grams_v1(v_query);
  if cardinality(v_grams)=0 then return '[]'::jsonb; end if;
  with matches as (
    select c.source_id,c.version,c.chunk_no,c.category,c.language,c.kind,c.title,c.question,c.body,
      (c.question is not null and lower(regexp_replace(normalize(trim(c.question),NFC),'[[:space:]]+',' ','g'))=v_query) as exact_question,
      (select count(*)::numeric/cardinality(v_grams) from unnest(v_grams) as q(gram) where q.gram=any(c.grams)) as score
    from public.shadow_ai_academy_search_chunks c
    join public.shadow_ai_academy_sources s on s.id=c.source_id and s.current_version=c.version
    where c.grams && v_grams and (p_category is null or c.category=p_category) and (p_language='multi' or c.language in (p_language,'multi'))
  ), ranked as (
    select *,row_number() over(partition by source_id order by exact_question desc,score desc,chunk_no) as source_rank from matches where score>=0.35
  ), page_rows as (
    select source_id,version,chunk_no,category,language,kind,title,question,body,round(score,4) as score,exact_question
    from ranked where source_rank<=2 order by exact_question desc,score desc,source_id,chunk_no limit p_limit
  )
  select coalesce(jsonb_agg(to_jsonb(p) order by exact_question desc,score desc,source_id,chunk_no),'[]'::jsonb) into v_result from page_rows p;
  return v_result;
end;
$$;

revoke all on function public.shadow_ai_academy_search_grams_v1(text) from public,anon,authenticated,service_role;
revoke all on function public.shadow_ai_academy_refresh_search_v1() from public,anon,authenticated,service_role;
revoke all on function public.shadow_ai_academy_search_v1(text,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.shadow_ai_academy_search_v1(text,text,text,integer) to service_role;
commit;
