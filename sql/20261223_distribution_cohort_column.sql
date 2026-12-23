begin;
alter table public.story_distribution_exposure_events
  add column if not exists audience_cohort text;
alter table public.story_distribution_exposure_events
  drop constraint if exists distribution_audience_cohort_valid;
alter table public.story_distribution_exposure_events
  add constraint distribution_audience_cohort_valid
  check (audience_cohort is null or audience_cohort ~ '^v1:[0-7]$');
commit;
