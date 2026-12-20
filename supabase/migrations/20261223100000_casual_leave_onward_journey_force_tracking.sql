-- Restore the requested 15 day C/L quota and record outbound rail travel dates.
update public.leave_policy set cl_quota = 15 where id = true;

alter table public.leave_applications
  add column if not exists onward_ticket_date date;

create or replace function public.validate_guest_rail_ticket_details()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.profile_id is null and new.govt_ticket then
    if new.ticket_mode is distinct from 'RAIL' or new.onward_ticket_date is null
      or not public.valid_guest_rail_train_options(new.ticket_trains) then
      raise exception 'Add a valid onward date and complete outbound rail options.' using errcode = '23514';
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
before insert or update of govt_ticket, ticket_mode, onward_ticket_date, ticket_trains, return_ticket, return_ticket_date, return_trains
on public.leave_applications
for each row execute function public.validate_guest_rail_ticket_details();

create or replace function public.submit_guest_leave_with_trains(
  p_fno text, p_rank text, p_full_name text, p_platoon text, p_leave_type text,
  p_start date, p_end date, p_contact text, p_reason text, p_ticket boolean,
  p_ticket_trains jsonb, p_onward_ticket_date date, p_return_ticket boolean,
  p_return_ticket_date date, p_return_trains jsonb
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
  if p_ticket and (p_onward_ticket_date is null or not public.valid_guest_rail_train_options(p_ticket_trains)) then
    raise exception 'Add a valid onward date and complete outbound rail options.' using errcode = '22023';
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
    onward_ticket_date = case when p_ticket then p_onward_ticket_date else null end,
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

revoke all on function public.submit_guest_leave_with_trains(text,text,text,text,text,date,date,text,text,boolean,jsonb,date,boolean,date,jsonb) from public, anon, authenticated;
grant execute on function public.submit_guest_leave_with_trains(text,text,text,text,text,date,date,text,text,boolean,jsonb,date,boolean,date,jsonb) to service_role;

create or replace function public.submit_guest_leave_batch(
  p_fno text, p_rank text, p_full_name text, p_platoon text, p_contact text,
  p_reason text, p_periods jsonb, p_ticket boolean, p_ticket_trains jsonb,
  p_onward_ticket_date date, p_return_ticket boolean, p_return_ticket_date date,
  p_return_trains jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  period jsonb;
  period_type text;
  period_start date;
  period_end date;
  total_el integer := 0;
  total_cl integer := 0;
  used_el integer := 0;
  used_cl integer := 0;
  base_el integer := 0;
  base_cl integer := 0;
  application_id uuid;
  application_ids jsonb := '[]'::jsonb;
  policy public.leave_policy%rowtype;
  normalized_fno text := upper(trim(coalesce(p_fno, '')));
begin
  if jsonb_typeof(p_periods) is distinct from 'array' or jsonb_array_length(p_periods) < 1 or jsonb_array_length(p_periods) > 120 then
    raise exception 'Add between 1 and 120 leave date periods.' using errcode = '22023';
  end if;
  if p_ticket and (p_onward_ticket_date is null or not public.valid_guest_rail_train_options(p_ticket_trains)) then
    raise exception 'Add a valid onward date and complete outbound rail options.' using errcode = '22023';
  end if;
  if p_return_ticket and (not p_ticket or p_return_ticket_date is null or not public.valid_guest_rail_train_options(p_return_trains)) then
    raise exception 'Add a valid return date and complete return train options.' using errcode = '22023';
  end if;
  select * into policy from public.leave_policy where id = true;
  if not found then raise exception 'Leave policy is not configured'; end if;
  perform pg_advisory_xact_lock(hashtext('public-leave-' || normalized_fno));
  for period in select value from jsonb_array_elements(p_periods) loop
    period_type := period ->> 'leave_type';
    if period_type not in ('E_L', 'C_L') then raise exception 'Choose Earned Leave (E/L) or Casual Leave (C/L).'; end if;
    period_start := (period ->> 'start_date')::date;
    period_end := (period ->> 'end_date')::date;
    if period_start is null or period_end is null or period_end < period_start then raise exception 'Choose valid leave dates.'; end if;
    if period_type = 'E_L' then total_el := total_el + period_end - period_start + 1;
    else total_cl := total_cl + period_end - period_start + 1; end if;
  end loop;
  if total_el > policy.el_quota or total_cl > policy.cl_quota then
    raise exception 'Selected periods exceed the annual E/L or C/L quota.' using errcode = '22023';
  end if;
  select coalesce(max(case when p.balance_year = policy.leave_year then p.base_el_used else 0 end), 0),
    coalesce(max(case when p.balance_year = policy.leave_year then p.base_cl_used else 0 end), 0)
  into base_el, base_cl from public.profiles p
  where upper(p.fno) = normalized_fno and p.role = 'USER' and p.status <> 'INACTIVE' and p.deleted_at is null;
  select base_el + coalesce(sum(la.el_days) filter (where la.status in ('PENDING', 'SANCTIONED')), 0),
    base_cl + coalesce(sum(la.cl_days) filter (where la.status in ('PENDING', 'SANCTIONED')), 0)
  into used_el, used_cl from public.leave_applications la
  where upper(la.fno) = normalized_fno
    and la.start_date >= make_date(policy.leave_year, 1, 1)
    and la.start_date <= make_date(policy.leave_year, 12, 31);
  if used_el + total_el > policy.el_quota or used_cl + total_cl > policy.cl_quota then
    raise exception 'Selected periods exceed the available E/L or C/L balance.' using errcode = '22023';
  end if;
  for period in select value from jsonb_array_elements(p_periods) loop
    application_id := public.submit_guest_leave_with_trains(
      p_fno, p_rank, p_full_name, p_platoon, period ->> 'leave_type',
      (period ->> 'start_date')::date, (period ->> 'end_date')::date,
      p_contact, p_reason, p_ticket, coalesce(p_ticket_trains, '[]'::jsonb), p_onward_ticket_date,
      p_return_ticket, p_return_ticket_date, coalesce(p_return_trains, '[]'::jsonb)
    );
    application_ids := application_ids || jsonb_build_array(application_id);
  end loop;
  return application_ids;
end;
$$;

revoke all on function public.submit_guest_leave_batch(text,text,text,text,text,text,jsonb,boolean,jsonb,date,boolean,date,jsonb) from public, anon, authenticated;
grant execute on function public.submit_guest_leave_batch(text,text,text,text,text,text,jsonb,boolean,jsonb,date,boolean,date,jsonb) to service_role;
