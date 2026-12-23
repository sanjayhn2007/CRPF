alter table public.leave_applications
  add column if not exists flp_option text not null default 'NIL',
  add column if not exists adflp_option text not null default 'NIL';

alter table public.leave_applications
  drop constraint if exists leave_applications_flp_option_check,
  drop constraint if exists leave_applications_adflp_option_check,
  add constraint leave_applications_flp_option_check
    check (flp_option in ('HOME_TOWN_TO_DUTY_PLACE', 'DUTY_PLACE_TO_HOME_TOWN', 'BOTH_SIDE', 'NIL')),
  add constraint leave_applications_adflp_option_check
    check (adflp_option in ('HOME_TOWN_TO_DUTY_PLACE', 'DUTY_PLACE_TO_HOME_TOWN', 'BOTH_SIDE', 'NIL'));

create or replace function public.set_leave_route_choices(
  p_application_id uuid,
  p_flp_option text,
  p_adflp_option text
) returns public.leave_applications
language plpgsql
security definer
set search_path = public
as $$
declare
  result public.leave_applications%rowtype;
begin
  if not public.is_active_user() then
    raise exception 'Active personnel account required';
  end if;
  if p_flp_option not in ('HOME_TOWN_TO_DUTY_PLACE', 'DUTY_PLACE_TO_HOME_TOWN', 'BOTH_SIDE', 'NIL')
    or p_adflp_option not in ('HOME_TOWN_TO_DUTY_PLACE', 'DUTY_PLACE_TO_HOME_TOWN', 'BOTH_SIDE', 'NIL') then
    raise exception 'Choose one valid FLP and ADFLP option';
  end if;
  update public.leave_applications
  set flp_option = p_flp_option, adflp_option = p_adflp_option, updated_at = now()
  where id = p_application_id and profile_id = auth.uid() and status = 'PENDING'
  returning * into result;
  if not found then
    raise exception 'Pending leave application not found';
  end if;
  return result;
end;
$$;

revoke all on function public.set_leave_route_choices(uuid, text, text) from public, anon;
grant execute on function public.set_leave_route_choices(uuid, text, text) to authenticated;
