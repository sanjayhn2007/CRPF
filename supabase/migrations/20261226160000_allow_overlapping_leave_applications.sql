-- Multiple leave applications may share dates. The admin review queue decides
-- which requests to sanction, so no database exclusion constraint should block
-- an application at insert time.
alter table public.leave_applications
  drop constraint if exists no_overlapping_guest_leave;

alter table public.leave_applications
  drop constraint if exists no_overlapping_live_leave;
