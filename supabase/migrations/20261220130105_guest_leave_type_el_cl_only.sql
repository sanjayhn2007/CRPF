-- Public personnel applications support Earned Leave and Casual Leave only.
create or replace function public.enforce_guest_leave_type()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.profile_id is null and new.leave_type not in ('E_L', 'C_L') then
    raise exception 'Choose Earned Leave (E/L) or Casual Leave (C/L)';
  end if;
  return new;
end;
$$;

drop trigger if exists guest_leave_type_el_cl_only on public.leave_applications;
create trigger guest_leave_type_el_cl_only
before insert on public.leave_applications
for each row execute function public.enforce_guest_leave_type();

revoke all on function public.enforce_guest_leave_type() from public, anon, authenticated;
