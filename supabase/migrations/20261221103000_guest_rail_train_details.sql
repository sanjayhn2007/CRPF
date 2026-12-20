alter table public.leave_applications
  add column if not exists ticket_serial text,
  add column if not exists ticket_train_number text,
  add column if not exists ticket_train_name text,
  add column if not exists ticket_coach text,
  add column if not exists return_ticket boolean not null default false,
  add column if not exists return_ticket_date date,
  add column if not exists return_ticket_from text,
  add column if not exists return_ticket_to text,
  add column if not exists return_ticket_serial text,
  add column if not exists return_train_number text,
  add column if not exists return_train_name text,
  add column if not exists return_ticket_coach text;

create or replace function public.validate_guest_rail_ticket_details()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.profile_id is null and new.govt_ticket then
    if new.ticket_mode is distinct from 'RAIL'
      or nullif(trim(new.ticket_from), '') is null
      or nullif(trim(new.ticket_to), '') is null
      or nullif(trim(new.ticket_train_number), '') is null
      or nullif(trim(new.ticket_train_name), '') is null
      or new.ticket_coach not in ('1AC', '2AC', '3AC') then
      raise exception 'Complete rail route, train and coach details are required.' using errcode = '23514';
    end if;
    if new.return_ticket then
      if new.return_ticket_date is null or new.return_ticket_date < new.end_date
        or nullif(trim(new.return_ticket_from), '') is null
        or nullif(trim(new.return_ticket_to), '') is null
        or nullif(trim(new.return_train_number), '') is null
        or nullif(trim(new.return_train_name), '') is null
        or new.return_ticket_coach not in ('1AC', '2AC', '3AC') then
        raise exception 'Complete return rail date, route, train and coach details are required.' using errcode = '23514';
      end if;
    end if;
  elsif new.profile_id is null and new.return_ticket then
    raise exception 'A return ticket requires a government rail ticket.' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_guest_rail_ticket_details on public.leave_applications;
create trigger validate_guest_rail_ticket_details
before insert or update of govt_ticket, ticket_mode, ticket_from, ticket_to, ticket_train_number, ticket_train_name, ticket_coach, return_ticket, return_ticket_date, return_ticket_from, return_ticket_to, return_train_number, return_train_name, return_ticket_coach
on public.leave_applications
for each row execute function public.validate_guest_rail_ticket_details();

create or replace function public.submit_guest_leave_with_train(
  p_fno text,
  p_rank text,
  p_full_name text,
  p_platoon text,
  p_leave_type text,
  p_start date,
  p_end date,
  p_contact text,
  p_reason text default '',
  p_ticket boolean default false,
  p_ticket_mode text default null,
  p_ticket_from text default null,
  p_ticket_to text default null,
  p_ticket_serial text default null,
  p_ticket_train_number text default null,
  p_ticket_train_name text default null,
  p_ticket_coach text default null,
  p_return_ticket boolean default false,
  p_return_ticket_date date default null,
  p_return_ticket_from text default null,
  p_return_ticket_to text default null,
  p_return_ticket_serial text default null,
  p_return_train_number text default null,
  p_return_train_name text default null,
  p_return_ticket_coach text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  application_id uuid;
begin
  if p_ticket then
    if p_ticket_mode is distinct from 'RAIL'
      or nullif(trim(p_ticket_from), '') is null
      or nullif(trim(p_ticket_to), '') is null
      or nullif(trim(p_ticket_train_number), '') is null
      or nullif(trim(p_ticket_train_name), '') is null
      or p_ticket_coach not in ('1AC', '2AC', '3AC') then
      raise exception 'Complete rail route, train and coach details are required.' using errcode = '22023';
    end if;
  elsif p_return_ticket then
    raise exception 'A return ticket requires a government rail ticket.' using errcode = '22023';
  end if;
  if p_return_ticket and (p_return_ticket_date is null or p_return_ticket_date < p_end
    or nullif(trim(p_return_ticket_from), '') is null
    or nullif(trim(p_return_ticket_to), '') is null
    or nullif(trim(p_return_train_number), '') is null
    or nullif(trim(p_return_train_name), '') is null
    or p_return_ticket_coach not in ('1AC', '2AC', '3AC')) then
    raise exception 'Complete return rail date, route, train and coach details are required.' using errcode = '22023';
  end if;

  application_id := public.submit_guest_leave(
    p_fno, p_rank, p_full_name, p_platoon, p_leave_type, p_start, p_end,
    p_contact, p_reason, false, null, null, null
  );
  update public.leave_applications set
    govt_ticket = p_ticket,
    ticket_mode = case when p_ticket then 'RAIL' else null end,
    ticket_from = case when p_ticket then trim(p_ticket_from) else null end,
    ticket_to = case when p_ticket then trim(p_ticket_to) else null end,
    ticket_serial = case when p_ticket then nullif(trim(p_ticket_serial), '') else null end,
    ticket_train_number = case when p_ticket then trim(p_ticket_train_number) else null end,
    ticket_train_name = case when p_ticket then trim(p_ticket_train_name) else null end,
    ticket_coach = case when p_ticket then p_ticket_coach else null end,
    return_ticket = p_ticket and p_return_ticket,
    return_ticket_date = case when p_return_ticket then p_return_ticket_date else null end,
    return_ticket_from = case when p_return_ticket then trim(p_return_ticket_from) else null end,
    return_ticket_to = case when p_return_ticket then trim(p_return_ticket_to) else null end,
    return_ticket_serial = case when p_return_ticket then nullif(trim(p_return_ticket_serial), '') else null end,
    return_train_number = case when p_return_ticket then trim(p_return_train_number) else null end,
    return_train_name = case when p_return_ticket then trim(p_return_train_name) else null end,
    return_ticket_coach = case when p_return_ticket then p_return_ticket_coach else null end
  where id = application_id;
  return application_id;
end;
$$;

revoke all on function public.submit_guest_leave_with_train(text,text,text,text,text,date,date,text,text,boolean,text,text,text,text,text,text,text,boolean,date,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.submit_guest_leave_with_train(text,text,text,text,text,date,date,text,text,boolean,text,text,text,text,text,text,text,boolean,date,text,text,text,text,text,text) to service_role;

