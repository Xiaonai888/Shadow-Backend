-- Batch 03 / 1: deterministic comparison, no extensions or AI calls.
begin;
create or replace function public.shadow_receipt_normalize_name_v1(p_name text)
returns text language sql immutable strict security invoker set search_path='' as $$
 select regexp_replace(upper(btrim(p_name)), '[[:space:]]+', '', 'g');
$$;
create or replace function public.shadow_receipt_name_match_v1(p_left text,p_right text)
returns text language plpgsql immutable security invoker set search_path='' as $$
declare a text; b text; n integer; m integer; i integer; j integer; prev integer[]; curr integer[];
begin
 if p_left is null or p_right is null or length(p_left)>160 or length(p_right)>160 then return 'missing'; end if;
 a:=public.shadow_receipt_normalize_name_v1(p_left); b:=public.shadow_receipt_normalize_name_v1(p_right);
 n:=length(a); m:=length(b);
 if n=0 or m=0 then return 'missing'; end if;
 if a=b then return 'exact'; end if;
 -- Fuzzy matches are suggestions only; short names never receive fuzzy status.
 if least(n,m)<5 or abs(n-m)>2 then return 'different'; end if;
 prev:=array(select generate_series(0,m));
 for i in 1..n loop
  curr:=array[i];
  for j in 1..m loop
   curr:=array_append(curr,least(prev[j+1]+1,curr[j]+1,prev[j]+case when substr(a,i,1)=substr(b,j,1) then 0 else 1 end));
  end loop;
  prev:=curr;
 end loop;
 if prev[m+1] <= 1
   or (greatest(n,m) >= 12 and prev[m+1] <= 2)
then
  return 'similar';
end if;
 return 'different';
end;
$$;
revoke all on function public.shadow_receipt_normalize_name_v1(text),public.shadow_receipt_name_match_v1(text,text) from public,anon,authenticated,service_role;
commit;
