create or replace function public.submit_guest_leave_batch(
  p_fno text,
  p_rank text,
  p_full_name text,
  p_platoon text,
  p_contact text,
  p_reason text,
  p_periods jsonb,
  p_ticket boolean,
  p_ticket_trains jsonb,
  p_return_ticket boolean,
  p_return_ticket_date date,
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
      p_contact, p_reason, p_ticket, coalesce(p_ticket_trains, '[]'::jsonb),
      p_return_ticket, p_return_ticket_date, coalesce(p_return_trains, '[]'::jsonb)
    );
    application_ids := application_ids || jsonb_build_array(application_id);
  end loop;
  return application_ids;
end;
$$;

revoke all on function public.submit_guest_leave_batch(text,text,text,text,text,text,jsonb,boolean,jsonb,boolean,date,jsonb) from public, anon, authenticated;
grant execute on function public.submit_guest_leave_batch(text,text,text,text,text,text,jsonb,boolean,jsonb,boolean,date,jsonb) to service_role;

