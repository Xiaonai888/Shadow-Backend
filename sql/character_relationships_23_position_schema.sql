-- Position Update 02 / 23. Additive, no backfill and no existing rows rewritten.
-- NULL means no explicit author order. Canonical order: layout_order NULLS LAST, character_id.
begin;
alter table public.character_relationship_members
  add column if not exists layout_order integer;
do $$
begin
  if not exists (select 1 from pg_constraint
    where conrelid='public.character_relationship_members'::regclass
      and conname='cr_members_layout_order_check') then
    alter table public.character_relationship_members add constraint cr_members_layout_order_check
      check (layout_order is null or layout_order between 1 and 10000);
  end if;
end $$;
create index if not exists cr_members_layout_order_idx
  on public.character_relationship_members(structure_id,level,layout_order,character_id);
commit;
