-- Restore the RPC signature used by the public leave submission functions.
-- Some deployments have the batch function without this helper overload.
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
