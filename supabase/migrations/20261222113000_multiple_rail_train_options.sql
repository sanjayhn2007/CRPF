alter table public.leave_applications
  add column if not exists ticket_trains jsonb not null default '[]'::jsonb,
  add column if not exists return_trains jsonb not null default '[]'::jsonb;

create or replace function public.valid_guest_rail_train_options(p_options jsonb)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
begin
  if jsonb_typeof(p_options) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_options) < 1 or jsonb_array_length(p_options) > 8 then return false; end if;
  return not exists (
    select 1 from jsonb_array_elements(p_options) as option_item
    where coalesce(trim(option_item ->> 'from'), '') = '' or length(option_item ->> 'from') > 100
      or coalesce(trim(option_item ->> 'to'), '') = '' or length(option_item ->> 'to') > 100
      or coalesce(trim(option_item ->> 'train_number'), '') = '' or length(option_item ->> 'train_number') > 20
      or coalesce(trim(option_item ->> 'train_name'), '') = '' or length(option_item ->> 'train_name') > 100
      or coalesce(option_item ->> 'coach', '') not in ('1AC', '2AC', '3AC')
      or length(coalesce(option_item ->> 'serial', '')) > 50
  );
end;
$$;

create or replace function public.validate_guest_rail_ticket_details()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.profile_id is null and new.govt_ticket then
    if new.ticket_mode is distinct from 'RAIL' or not public.valid_guest_rail_train_options(new.ticket_trains) then
      raise exception 'Add at least one complete rail train option.' using errcode = '23514';
    end if;
    if new.return_ticket and (new.return_ticket_date is null or new.return_ticket_date < new.end_date
      or not public.valid_guest_rail_train_options(new.return_trains)) then
      raise exception 'Add a valid return date and at least one complete return train option.' using errcode = '23514';
    end if;
  elsif new.profile_id is null and new.return_ticket then
    raise exception 'A return ticket requires a government rail ticket.' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_guest_rail_ticket_details on public.leave_applications;
create trigger validate_guest_rail_ticket_details
before insert or update of govt_ticket, ticket_mode, ticket_trains, return_ticket, return_ticket_date, return_trains
on public.leave_applications
for each row execute function public.validate_guest_rail_ticket_details();

create or replace function public.submit_guest_leave_with_trains(
  p_fno text,
  p_rank text,
  p_full_name text,
  p_platoon text,
  p_leave_type text,
  p_start date,
  p_end date,
  p_contact text,
  p_reason text,
  p_ticket boolean,
  p_ticket_trains jsonb,
  p_return_ticket boolean,
  p_return_ticket_date date,
  p_return_trains jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  application_id uuid;
  outbound jsonb;
  return_option jsonb;
begin
  if p_ticket and not public.valid_guest_rail_train_options(p_ticket_trains) then
    raise exception 'Add at least one complete rail train option.' using errcode = '22023';
  end if;
  if p_return_ticket and (not p_ticket or p_return_ticket_date is null or p_return_ticket_date < p_end
    or not public.valid_guest_rail_train_options(p_return_trains)) then
    raise exception 'Add a valid return date and at least one complete return train option.' using errcode = '22023';
  end if;

  application_id := public.submit_guest_leave(
    p_fno, p_rank, p_full_name, p_platoon, p_leave_type, p_start, p_end,
    p_contact, p_reason, false, null, null, null
  );
  outbound := case when p_ticket then p_ticket_trains -> 0 else '{}'::jsonb end;
  return_option := case when p_return_ticket then p_return_trains -> 0 else '{}'::jsonb end;
  update public.leave_applications set
    govt_ticket = p_ticket,
    ticket_mode = case when p_ticket then 'RAIL' else null end,
    ticket_trains = case when p_ticket then p_ticket_trains else '[]'::jsonb end,
    ticket_from = nullif(outbound ->> 'from', ''),
    ticket_to = nullif(outbound ->> 'to', ''),
    ticket_serial = nullif(outbound ->> 'serial', ''),
    ticket_train_number = nullif(outbound ->> 'train_number', ''),
    ticket_train_name = nullif(outbound ->> 'train_name', ''),
    ticket_coach = nullif(outbound ->> 'coach', ''),
    return_ticket = p_ticket and p_return_ticket,
    return_ticket_date = case when p_return_ticket then p_return_ticket_date else null end,
    return_trains = case when p_return_ticket then p_return_trains else '[]'::jsonb end,
    return_ticket_from = nullif(return_option ->> 'from', ''),
    return_ticket_to = nullif(return_option ->> 'to', ''),
    return_ticket_serial = nullif(return_option ->> 'serial', ''),
    return_train_number = nullif(return_option ->> 'train_number', ''),
    return_train_name = nullif(return_option ->> 'train_name', ''),
    return_ticket_coach = nullif(return_option ->> 'coach', '')
  where id = application_id;
  return application_id;
end;
$$;

revoke all on function public.submit_guest_leave_with_trains(text,text,text,text,text,date,date,text,text,boolean,jsonb,boolean,date,jsonb) from public, anon, authenticated;
grant execute on function public.submit_guest_leave_with_trains(text,text,text,text,text,date,date,text,text,boolean,jsonb,boolean,date,jsonb) to service_role;

