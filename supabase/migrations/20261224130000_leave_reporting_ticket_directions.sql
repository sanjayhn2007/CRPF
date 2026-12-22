alter table public.leave_applications
  add column if not exists flp_direction text,
  add column if not exists adflp_direction text;

alter table public.leave_applications
  drop constraint if exists leave_applications_flp_direction_check,
  drop constraint if exists leave_applications_adflp_direction_check;

alter table public.leave_applications
  add constraint leave_applications_flp_direction_check
    check (flp_direction is null or flp_direction in ('DUTY_TO_HOME', 'HOME_TO_DUTY', 'BOTH')),
  add constraint leave_applications_adflp_direction_check
    check (adflp_direction is null or adflp_direction in ('DUTY_TO_HOME', 'HOME_TO_DUTY', 'BOTH'));
