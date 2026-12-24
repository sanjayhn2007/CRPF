-- jsonb array operators accept integer indexes. WITH ORDINALITY returns bigint,
-- so cast the zero-based index before looking up each created leave row.
create or replace function public.submit_guest_month_leave_batch(
  p_fno text, p_rank text, p_full_name text, p_platoon text, p_contact text,
  p_reason text, p_periods jsonb, p_ticket boolean, p_ticket_trains jsonb,
  p_onward_ticket_date date, p_return_ticket boolean, p_return_ticket_date date,
  p_return_trains jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  period jsonb;
  period_index bigint;
  period_type text;
  period_start date;
  period_end date;
  requested_days integer;
  application_ids jsonb;
  application_id uuid;
begin
  if jsonb_typeof(p_periods) is distinct from 'array' or jsonb_array_length(p_periods) < 1 or jsonb_array_length(p_periods) > 120 then
    raise exception 'Add between 1 and 120 leave entries.' using errcode = '22023';
  end if;

  for period, period_index in
    select value, ordinality from jsonb_array_elements(p_periods) with ordinality
  loop
    period_type := upper(trim(coalesce(period ->> 'leave_type', '')));
    period_start := (period ->> 'start_date')::date;
    period_end := (period ->> 'end_date')::date;
    requested_days := nullif(period ->> 'requested_days', '')::integer;
    if period_type not in ('E_L', 'C_L') then raise exception 'Choose E/L or C/L for each leave entry.' using errcode = '22023'; end if;
    if period_start is null or period_end is null or period_end < period_start
      or date_trunc('month', period_start)::date <> period_start
      or date_trunc('month', period_end)::date <> period_start
      or period_end <> (date_trunc('month', period_start) + interval '1 month - 1 day')::date then
      raise exception 'Choose a valid month for each leave entry.' using errcode = '22023';
    end if;
    if requested_days is null or requested_days < 1 or requested_days > (period_end - period_start + 1) then
      raise exception 'Leave days must fit within the selected month.' using errcode = '22023';
    end if;
  end loop;

  application_ids := public.submit_guest_leave_batch(
    p_fno, p_rank, p_full_name, p_platoon, p_contact, p_reason, p_periods,
    p_ticket, p_ticket_trains, p_onward_ticket_date, p_return_ticket,
    p_return_ticket_date, p_return_trains
  );

  for period, period_index in
    select value, ordinality from jsonb_array_elements(p_periods) with ordinality
  loop
    requested_days := (period ->> 'requested_days')::integer;
    application_id := (application_ids ->> (period_index::integer - 1))::uuid;
    update public.leave_applications
    set days = requested_days,
        el_days = case when upper(trim(period ->> 'leave_type')) = 'E_L' then requested_days else 0 end,
        cl_days = case when upper(trim(period ->> 'leave_type')) = 'C_L' then requested_days else 0 end,
        updated_at = now()
    where id = application_id;
  end loop;

  return application_ids;
end;
$$;

revoke all on function public.submit_guest_month_leave_batch(text,text,text,text,text,text,jsonb,boolean,jsonb,date,boolean,date,jsonb) from public, anon, authenticated;
grant execute on function public.submit_guest_month_leave_batch(text,text,text,text,text,text,jsonb,boolean,jsonb,date,boolean,date,jsonb) to service_role;
