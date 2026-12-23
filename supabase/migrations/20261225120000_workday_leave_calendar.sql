-- Public leave applications use chargeable working days and the supplied 2027 holiday list.
create or replace function public.guest_holiday_type(p_date date)
returns text
language sql immutable strict parallel safe
set search_path = ''
as $$
  select case
    when p_date in (date '2027-01-14', date '2027-03-10', date '2027-03-23', date '2027-03-26', date '2027-05-17', date '2027-05-20', date '2027-06-16', date '2027-10-02', date '2027-10-08', date '2027-10-09', date '2027-11-14', date '2027-12-25') then 'GH'
    when p_date in (date '2027-01-01', date '2027-03-02', date '2027-03-05', date '2027-03-06', date '2027-03-11', date '2027-03-19', date '2027-03-20', date '2027-03-22', date '2027-03-28', date '2027-04-07', date '2027-04-14', date '2027-04-15', date '2027-08-05', date '2027-08-17', date '2027-09-04', date '2027-09-12', date '2027-10-06', date '2027-10-07', date '2027-10-15', date '2027-10-18', date '2027-10-28', date '2027-10-30', date '2027-10-31', date '2027-11-04', date '2027-11-24', date '2027-12-24') then 'RH'
    else null
  end
$$;

create or replace function public.guest_leave_days(p_start date, p_end date)
returns integer
language sql immutable strict parallel safe
set search_path = ''
as $$
  select count(*)::integer
  from generate_series(p_start, p_end, interval '1 day') as day_value
  where extract(dow from day_value) <> 0
    and public.guest_holiday_type(day_value::date) is distinct from 'GH'
$$;

-- Keep the existing columns but store chargeable days instead of calendar span length.
alter table public.leave_applications alter column days drop expression;
alter table public.leave_applications alter column el_days drop expression;
alter table public.leave_applications alter column cl_days drop expression;

update public.leave_applications set
  days = case when leave_type in ('E_L', 'C_L', 'E_L_CL') then public.guest_leave_days(start_date, end_date) else end_date - start_date + 1 end,
  el_days = case when leave_type = 'E_L' then public.guest_leave_days(start_date, end_date) when leave_type = 'E_L_CL' then greatest(0, public.guest_leave_days(start_date, end_date) - 5) else 0 end,
  cl_days = case when leave_type = 'C_L' then public.guest_leave_days(start_date, end_date) when leave_type = 'E_L_CL' then least(5, public.guest_leave_days(start_date, end_date)) else 0 end;

create or replace function public.set_leave_application_day_counts()
returns trigger
language plpgsql
set search_path = ''
as $$
declare chargeable integer;
begin
  chargeable := public.guest_leave_days(new.start_date, new.end_date);
  if new.leave_type in ('E_L', 'C_L', 'E_L_CL') then
    new.days := chargeable;
  else
    new.days := new.end_date - new.start_date + 1;
  end if;
  new.el_days := case when new.leave_type = 'E_L' then chargeable when new.leave_type = 'E_L_CL' then greatest(0, chargeable - 5) else 0 end;
  new.cl_days := case when new.leave_type = 'C_L' then chargeable when new.leave_type = 'E_L_CL' then least(5, chargeable) else 0 end;
  return new;
end;
$$;

drop trigger if exists set_leave_application_day_counts on public.leave_applications;
create trigger set_leave_application_day_counts
before insert or update of leave_type, start_date, end_date on public.leave_applications
for each row execute function public.set_leave_application_day_counts();

create or replace function public.submit_guest_leave(
  p_fno text, p_rank text, p_full_name text, p_platoon text, p_leave_type text,
  p_start date, p_end date, p_contact text, p_reason text default '',
  p_ticket boolean default false, p_ticket_mode text default null,
  p_ticket_from text default null, p_ticket_to text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_fno text := upper(trim(coalesce(p_fno, '')));
  v_rank text := upper(trim(coalesce(p_rank, '')));
  v_name text := trim(coalesce(p_full_name, ''));
  v_platoon text := trim(coalesce(p_platoon, ''));
  v_contact text := trim(coalesce(p_contact, ''));
  v_type text := upper(trim(coalesce(p_leave_type, '')));
  v_leave_year integer;
  pol public.leave_policy%rowtype;
  inserted_id uuid;
  used_el integer;
  used_cl integer;
  base_el integer := 0;
  base_cl integer := 0;
  days_requested integer;
  new_el integer;
  new_cl integer;
  used_rh integer;
begin
  if v_fno !~ '^[A-Z0-9/-]{1,24}$' then raise exception 'Enter a valid Force Number'; end if;
  if v_rank not in ('INSP', 'SI', 'ASI', 'HC', 'CT') then raise exception 'Choose a valid rank'; end if;
  if length(v_name) not between 2 and 120 then raise exception 'Enter your full name'; end if;
  if length(v_platoon) > 40 then raise exception 'Platoon name is too long'; end if;
  if v_contact !~ '^[+]?[0-9 ()-]{7,20}$' then raise exception 'Enter a valid contact number'; end if;
  if v_type not in ('E_L', 'C_L', 'E_L_CL', 'R_H', 'MEDICAL_LKD', 'PATERNITY_SPL') then raise exception 'Choose a valid leave type'; end if;
  if p_end is null or p_start is null or p_end < p_start then raise exception 'Choose valid leave dates'; end if;
  if length(coalesce(p_reason, '')) > 1000 then raise exception 'The reason is too long'; end if;
  if p_ticket and (p_ticket_mode <> 'RAIL' or nullif(trim(coalesce(p_ticket_from, '')), '') is null or nullif(trim(coalesce(p_ticket_to, '')), '') is null) then raise exception 'Government ticket transport is limited to Rail; enter the route'; end if;
  select * into pol from public.leave_policy where id = true;
  if not found then raise exception 'Leave policy is not configured'; end if;
  v_leave_year := extract(year from p_start)::integer;
  days_requested := case when v_type in ('E_L', 'C_L') then public.guest_leave_days(p_start, p_end) else p_end - p_start + 1 end;
  if v_type in ('E_L', 'C_L') and days_requested < 1 then raise exception 'Choose at least one working leave day'; end if;
  if v_type = 'R_H' and (p_start <> p_end or public.guest_holiday_type(p_start) is distinct from 'RH') then raise exception 'Choose a date from the supplied restricted holiday list'; end if;
  if days_requested > pol.el_quota + pol.cl_quota then raise exception 'Requested leave exceeds the maximum allowed days'; end if;
  new_el := case v_type when 'E_L' then days_requested when 'E_L_CL' then greatest(0, days_requested - 5) else 0 end;
  new_cl := case v_type when 'C_L' then days_requested when 'E_L_CL' then least(5, days_requested) else 0 end;
  perform pg_advisory_xact_lock(hashtext('public-leave-' || v_fno || '-' || v_leave_year));
  if exists (select 1 from public.leave_applications la where upper(la.fno) = v_fno and la.status in ('PENDING', 'SANCTIONED') and la.start_date <= p_end and la.end_date >= p_start) then
    raise exception 'You already have an application for dates that overlap this range';
  end if;
  select coalesce(max(case when p.balance_year = v_leave_year then p.base_el_used else 0 end), 0),
    coalesce(max(case when p.balance_year = v_leave_year then p.base_cl_used else 0 end), 0)
  into base_el, base_cl from public.profiles p
  where upper(p.fno) = v_fno and p.role = 'USER' and p.status <> 'INACTIVE' and p.deleted_at is null;
  select base_el + coalesce(sum(la.el_days) filter (where la.status in ('PENDING', 'SANCTIONED')), 0),
    base_cl + coalesce(sum(la.cl_days) filter (where la.status in ('PENDING', 'SANCTIONED')), 0),
    count(*) filter (where la.leave_type = 'R_H' and la.status in ('PENDING', 'SANCTIONED'))
  into used_el, used_cl, used_rh from public.leave_applications la where upper(la.fno) = v_fno and extract(year from la.start_date)::integer = v_leave_year;
  if used_el + new_el > pol.el_quota or used_cl + new_cl > pol.cl_quota then raise exception 'Requested leave exceeds the available leave balance for %', v_leave_year; end if;
  if v_type = 'R_H' and used_rh >= 2 then raise exception 'Each person may select up to two restricted holidays'; end if;
  insert into public.leave_applications(profile_id, fno, rank, full_name, platoon, leave_type, start_date, end_date, govt_ticket, ticket_mode, ticket_from, ticket_to, contact, reason)
  values (null, v_fno, v_rank, v_name, v_platoon, v_type, p_start, p_end, coalesce(p_ticket, false), case when p_ticket then p_ticket_mode else null end, case when p_ticket then left(trim(p_ticket_from), 100) else null end, case when p_ticket then left(trim(p_ticket_to), 100) else null end, v_contact, left(trim(coalesce(p_reason, '')), 1000))
  returning id into inserted_id;
  return inserted_id;
end;
$$;

create or replace function public.submit_guest_leave_batch(
  p_fno text, p_rank text, p_full_name text, p_platoon text, p_contact text,
  p_reason text, p_periods jsonb, p_ticket boolean, p_ticket_trains jsonb,
  p_onward_ticket_date date, p_return_ticket boolean, p_return_ticket_date date,
  p_return_trains jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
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
  rh_count integer := 0;
  already_used_rh integer := 0;
begin
  if jsonb_typeof(p_periods) is distinct from 'array' or jsonb_array_length(p_periods) < 1 or jsonb_array_length(p_periods) > 120 then raise exception 'Add between 1 and 120 leave date periods.' using errcode = '22023'; end if;
  select * into policy from public.leave_policy where id = true;
  if not found then raise exception 'Leave policy is not configured'; end if;
  perform pg_advisory_xact_lock(hashtext('public-leave-' || normalized_fno || '-' || policy.leave_year));
  for period in select value from jsonb_array_elements(p_periods) loop
    period_type := period ->> 'leave_type';
    period_start := (period ->> 'start_date')::date;
    period_end := (period ->> 'end_date')::date;
    if period_start is null or period_end is null or period_end < period_start then raise exception 'Choose valid leave dates.'; end if;
    if period_type = 'E_L' then total_el := total_el + public.guest_leave_days(period_start, period_end);
    elsif period_type = 'C_L' then total_cl := total_cl + public.guest_leave_days(period_start, period_end);
    elsif period_type = 'R_H' and period_start = period_end and public.guest_holiday_type(period_start) = 'RH' then rh_count := rh_count + 1;
    else raise exception 'Choose valid E/L, C/L, or listed R/H dates.'; end if;
  end loop;
  if rh_count > 2 then raise exception 'Choose no more than two restricted holidays'; end if;
  select coalesce(max(case when p.balance_year = policy.leave_year then p.base_el_used else 0 end), 0), coalesce(max(case when p.balance_year = policy.leave_year then p.base_cl_used else 0 end), 0)
  into base_el, base_cl from public.profiles p where upper(p.fno) = normalized_fno and p.role = 'USER' and p.status <> 'INACTIVE' and p.deleted_at is null;
  select base_el + coalesce(sum(la.el_days) filter (where la.status in ('PENDING', 'SANCTIONED')), 0), base_cl + coalesce(sum(la.cl_days) filter (where la.status in ('PENDING', 'SANCTIONED')), 0), count(*) filter (where la.leave_type = 'R_H')
  into used_el, used_cl, already_used_rh from public.leave_applications la where upper(la.fno) = normalized_fno and extract(year from la.start_date)::integer = policy.leave_year and la.status in ('PENDING', 'SANCTIONED');
  if used_el + total_el > policy.el_quota or used_cl + total_cl > policy.cl_quota then raise exception 'Selected periods exceed the available E/L or C/L balance.' using errcode = '22023'; end if;
  if already_used_rh + rh_count > 2 then raise exception 'Each person may select up to two restricted holidays'; end if;
  for period in select value from jsonb_array_elements(p_periods) loop
    application_id := public.submit_guest_leave_with_trains(p_fno, p_rank, p_full_name, p_platoon, period ->> 'leave_type', (period ->> 'start_date')::date, (period ->> 'end_date')::date, p_contact, p_reason, p_ticket, coalesce(p_ticket_trains, '[]'::jsonb), p_onward_ticket_date, p_return_ticket, p_return_ticket_date, coalesce(p_return_trains, '[]'::jsonb));
    application_ids := application_ids || jsonb_build_array(application_id);
  end loop;
  return application_ids;
end;
$$;

revoke all on function public.guest_holiday_type(date), public.guest_leave_days(date,date) from public, anon, authenticated;
grant execute on function public.guest_holiday_type(date), public.guest_leave_days(date,date) to service_role;
revoke all on function public.submit_guest_leave_batch(text,text,text,text,text,text,jsonb,boolean,jsonb,date,boolean,date,jsonb) from public, anon, authenticated;
grant execute on function public.submit_guest_leave_batch(text,text,text,text,text,text,jsonb,boolean,jsonb,date,boolean,date,jsonb) to service_role;
