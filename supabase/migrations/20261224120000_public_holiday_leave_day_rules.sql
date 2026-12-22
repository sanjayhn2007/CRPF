-- The 2027 GH list is excluded from E/L and C/L day totals. Sundays are excluded every year.
create or replace function public.is_2027_general_holiday(p_date date)
returns boolean language sql immutable parallel safe set search_path = '' as $$
  select p_date = any (array[
    date '2027-01-14', date '2027-01-26', date '2027-03-10', date '2027-03-23', date '2027-03-26',
    date '2027-04-19', date '2027-05-17', date '2027-05-20', date '2027-06-16', date '2027-08-15',
    date '2027-10-02', date '2027-10-08', date '2027-10-09', date '2027-10-29', date '2027-11-14', date '2027-12-25'
  ]::date[])
$$;

create or replace function public.is_2027_restricted_holiday(p_date date)
returns boolean language sql immutable parallel safe set search_path = '' as $$
  select p_date = any (array[
    date '2027-01-01', date '2027-01-15', date '2027-02-11', date '2027-02-19', date '2027-02-20',
    date '2027-03-02', date '2027-03-05', date '2027-03-06', date '2027-03-22', date '2027-03-28',
    date '2027-04-07', date '2027-04-14', date '2027-04-15', date '2027-05-09', date '2027-07-05',
    date '2027-08-15', date '2027-08-17', date '2027-09-04', date '2027-09-12', date '2027-10-06',
    date '2027-10-07', date '2027-10-15', date '2027-10-18', date '2027-10-28', date '2027-10-30',
    date '2027-10-31', date '2027-11-04', date '2027-11-24', date '2027-12-12', date '2027-12-24'
  ]::date[])
$$;

create or replace function public.leave_chargeable_days(p_start date, p_end date)
returns integer language sql immutable parallel safe set search_path = '' as $$
  select count(*)::integer
  from generate_series(p_start, p_end, interval '1 day') as d(day)
  where extract(dow from d.day) <> 0 and not public.is_2027_general_holiday(d.day::date)
$$;

alter table public.leave_applications alter column days drop expression;
alter table public.leave_applications alter column el_days drop expression;
alter table public.leave_applications alter column cl_days drop expression;
alter table public.leave_applications alter column days add generated always as (
  case when leave_type = 'R_H' then end_date - start_date + 1 else public.leave_chargeable_days(start_date, end_date) end
) stored;
alter table public.leave_applications alter column el_days add generated always as (
  case leave_type when 'E_L' then public.leave_chargeable_days(start_date, end_date)
    when 'E_L_CL' then greatest(0, public.leave_chargeable_days(start_date, end_date) - 5) else 0 end
) stored;
alter table public.leave_applications alter column cl_days add generated always as (
  case leave_type when 'C_L' then public.leave_chargeable_days(start_date, end_date)
    when 'E_L_CL' then least(5, public.leave_chargeable_days(start_date, end_date)) else 0 end
) stored;

create or replace function public.submit_leave(
  p_type text, p_start date, p_end date, p_ticket boolean default false,
  p_ticket_mode text default null, p_ticket_from text default null, p_ticket_to text default null,
  p_contact text default '', p_reason text default ''
) returns public.leave_applications
language plpgsql security definer set search_path = '' as $$
declare p public.profiles%rowtype; pol public.leave_policy%rowtype; result public.leave_applications%rowtype;
  used_el integer; used_cl integer; new_el integer; new_cl integer; rh_used integer; days_requested integer;
begin
  select * into p from public.profiles where id = auth.uid() and status='ACTIVE' and deleted_at is null;
  if not found then raise exception 'Active personnel account required'; end if;
  select * into pol from public.leave_policy where id=true;
  if not found then raise exception 'Leave policy is not configured'; end if;
  if p_type not in ('E_L','C_L','E_L_CL','R_H','MEDICAL_LKD','PATERNITY_SPL') then raise exception 'Invalid leave type'; end if;
  if p_start < make_date(pol.leave_year,1,1) or p_end > make_date(pol.leave_year,12,31) or p_end < p_start then raise exception 'Leave dates must be within the leave year'; end if;
  perform pg_advisory_xact_lock(hashtext('public-leave-'||p.fno||'-'||pol.leave_year));
  days_requested := case when p_type = 'R_H' then p_end-p_start+1 else public.leave_chargeable_days(p_start,p_end) end;
  if days_requested < 1 then raise exception 'The selected period contains no chargeable leave days'; end if;
  if (p_end-p_start+1) > pol.el_quota + pol.cl_quota then raise exception 'Leave period exceeds annual quota'; end if;
  if p_ticket and (p_ticket_mode is null or nullif(trim(p_ticket_from),'') is null or nullif(trim(p_ticket_to),'') is null) then raise exception 'Provide ticket mode and route'; end if;
  if p_type = 'R_H' then
    if p_start <> p_end or not public.is_2027_restricted_holiday(p_start) then raise exception 'Choose one date from the 2027 R/H list'; end if;
    select count(*) into rh_used from public.leave_applications where profile_id=p.id and leave_type='R_H' and status in ('PENDING','SANCTIONED') and extract(year from start_date)::integer=pol.leave_year;
    if rh_used >= 2 then raise exception 'Each person may use up to two R/H days per year'; end if;
  end if;
  new_el := case p_type when 'E_L' then days_requested when 'E_L_CL' then greatest(0,days_requested-5) else 0 end;
  new_cl := case p_type when 'C_L' then days_requested when 'E_L_CL' then least(5,days_requested) else 0 end;
  select case when p.balance_year=pol.leave_year then p.base_el_used else 0 end + coalesce(sum(el_days) filter (where status in ('PENDING','SANCTIONED')),0),
         case when p.balance_year=pol.leave_year then p.base_cl_used else 0 end + coalesce(sum(cl_days) filter (where status in ('PENDING','SANCTIONED')),0)
  into used_el, used_cl from public.leave_applications where profile_id=p.id and start_date>=make_date(pol.leave_year,1,1) and start_date<=make_date(pol.leave_year,12,31);
  if used_el + new_el > pol.el_quota or used_cl + new_cl > pol.cl_quota then raise exception 'Requested leave exceeds available E/L or C/L balance'; end if;
  insert into public.leave_applications(profile_id,fno,rank,full_name,platoon,leave_type,start_date,end_date,govt_ticket,ticket_mode,ticket_from,ticket_to,contact,reason)
    values(p.id,p.fno,p.rank,p.full_name,p.platoon,p_type,p_start,p_end,p_ticket,p_ticket_mode,nullif(trim(p_ticket_from),''),nullif(trim(p_ticket_to),''),left(trim(p_contact),40),left(trim(p_reason),1000)) returning * into result;
  return result;
end $$;

create or replace function public.submit_guest_leave(
  p_fno text, p_rank text, p_full_name text, p_platoon text, p_leave_type text,
  p_start date, p_end date, p_contact text, p_reason text default '', p_ticket boolean default false,
  p_ticket_mode text default null, p_ticket_from text default null, p_ticket_to text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_fno text := upper(trim(coalesce(p_fno, ''))); v_rank text := upper(trim(coalesce(p_rank, '')));
  v_name text := trim(coalesce(p_full_name, '')); v_platoon text := trim(coalesce(p_platoon, ''));
  v_contact text := trim(coalesce(p_contact, '')); pol public.leave_policy%rowtype; inserted_id uuid;
  used_el integer; used_cl integer; base_el integer := 0; base_cl integer := 0;
  days_requested integer; new_el integer; new_cl integer; rh_used integer;
begin
  if v_fno !~ '^[A-Z0-9/-]{1,24}$' then raise exception 'Enter a valid Force Number'; end if;
  if v_rank not in ('INSP','SI','ASI','HC','CT') then raise exception 'Choose a valid rank'; end if;
  if length(v_name) not between 2 and 120 then raise exception 'Enter your full name'; end if;
  if length(v_platoon)>40 then raise exception 'Platoon name is too long'; end if;
  if v_contact !~ '^[+]?[0-9 ()-]{7,20}$' then raise exception 'Enter a valid contact number'; end if;
  if p_leave_type not in ('E_L','C_L','E_L_CL','R_H','MEDICAL_LKD','PATERNITY_SPL') then raise exception 'Choose a valid leave type'; end if;
  if p_start is null or p_end is null or p_end<p_start or extract(year from p_end)::integer<>extract(year from p_start)::integer then raise exception 'Choose valid dates within one calendar year'; end if;
  if length(coalesce(p_reason,''))>1000 then raise exception 'The reason is too long'; end if;
  if p_ticket and (p_ticket_mode<>'RAIL' or nullif(trim(coalesce(p_ticket_from,'')),'') is null or nullif(trim(coalesce(p_ticket_to,'')),'') is null) then raise exception 'Government ticket transport is limited to Rail; enter the route'; end if;
  select * into pol from public.leave_policy where id=true;
  if not found then raise exception 'Leave policy is not configured'; end if;
  if extract(year from p_start)::integer<>pol.leave_year then raise exception 'Leave dates must be within the leave year'; end if;
  perform pg_advisory_xact_lock(hashtext('public-leave-'||v_fno||'-'||pol.leave_year));
  days_requested := case when p_leave_type='R_H' then p_end-p_start+1 else public.leave_chargeable_days(p_start,p_end) end;
  if days_requested<1 then raise exception 'The selected period contains no chargeable leave days'; end if;
  if p_leave_type='R_H' then
    if p_start<>p_end or not public.is_2027_restricted_holiday(p_start) then raise exception 'Choose one date from the 2027 R/H list'; end if;
    select count(*) into rh_used from public.leave_applications where upper(fno)=v_fno and leave_type='R_H' and status in ('PENDING','SANCTIONED') and extract(year from start_date)::integer=pol.leave_year;
    if rh_used>=2 then raise exception 'Each person may use up to two R/H days per year'; end if;
  end if;
  if length(coalesce(p_reason,''))>1000 then raise exception 'The reason is too long'; end if;
  perform pg_advisory_xact_lock(hashtext('public-leave-'||v_fno||'-'||pol.leave_year));
  if exists(select 1 from public.leave_applications la where upper(la.fno)=v_fno and la.status in ('PENDING','SANCTIONED') and la.start_date<=p_end and la.end_date>=p_start) then raise exception 'You already have an application for dates that overlap this range'; end if;
  select coalesce(max(case when p.balance_year=pol.leave_year then p.base_el_used else 0 end),0),coalesce(max(case when p.balance_year=pol.leave_year then p.base_cl_used else 0 end),0)
    into base_el,base_cl from public.profiles p where upper(p.fno)=v_fno and p.role='USER' and p.status<>'INACTIVE' and p.deleted_at is null;
  select base_el+coalesce(sum(el_days) filter(where status in ('PENDING','SANCTIONED')),0),base_cl+coalesce(sum(cl_days) filter(where status in ('PENDING','SANCTIONED')),0)
    into used_el,used_cl from public.leave_applications la where upper(la.fno)=v_fno and extract(year from la.start_date)::integer=pol.leave_year;
  new_el:=case p_leave_type when 'E_L' then days_requested when 'E_L_CL' then greatest(0,days_requested-5) else 0 end;
  new_cl:=case p_leave_type when 'C_L' then days_requested when 'E_L_CL' then least(5,days_requested) else 0 end;
  if used_el+new_el>pol.el_quota or used_cl+new_cl>pol.cl_quota then raise exception 'Requested leave exceeds the available E/L or C/L balance'; end if;
  insert into public.leave_applications(profile_id,fno,rank,full_name,platoon,leave_type,start_date,end_date,govt_ticket,ticket_mode,ticket_from,ticket_to,contact,reason)
  values(null,v_fno,v_rank,v_name,v_platoon,p_leave_type,p_start,p_end,coalesce(p_ticket,false),case when p_ticket then p_ticket_mode else null end,case when p_ticket then left(trim(p_ticket_from),100) else null end,case when p_ticket then left(trim(p_ticket_to),100) else null end,v_contact,left(trim(coalesce(p_reason,'')),1000)) returning id into inserted_id;
  return inserted_id;
end $$;

create or replace function public.submit_guest_leave_batch(
  p_fno text, p_rank text, p_full_name text, p_platoon text, p_contact text,
  p_reason text, p_periods jsonb, p_ticket boolean, p_ticket_trains jsonb,
  p_onward_ticket_date date, p_return_ticket boolean, p_return_ticket_date date,
  p_return_trains jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare period jsonb; period_type text; period_start date; period_end date; total_el integer:=0; total_cl integer:=0;
  total_rh integer:=0; used_el integer:=0; used_cl integer:=0; base_el integer:=0; base_cl integer:=0;
  used_rh integer:=0; application_id uuid; application_ids jsonb:='[]'::jsonb; policy public.leave_policy%rowtype;
  normalized_fno text:=upper(trim(coalesce(p_fno,''))); period_days integer;
begin
  if jsonb_typeof(p_periods) is distinct from 'array' or jsonb_array_length(p_periods)<1 or jsonb_array_length(p_periods)>120 then raise exception 'Add between 1 and 120 leave date periods.' using errcode='22023'; end if;
  if p_ticket and (p_onward_ticket_date is null or not public.valid_guest_rail_train_options(p_ticket_trains)) then raise exception 'Add a valid onward date and complete outbound rail options.' using errcode='22023'; end if;
  if p_return_ticket and (not p_ticket or p_return_ticket_date is null or not public.valid_guest_rail_train_options(p_return_trains)) then raise exception 'Add a valid return date and complete return train options.' using errcode='22023'; end if;
  select * into policy from public.leave_policy where id=true;
  if not found then raise exception 'Leave policy is not configured'; end if;
  perform pg_advisory_xact_lock(hashtext('public-leave-'||normalized_fno||'-'||policy.leave_year));
  for period in select value from jsonb_array_elements(p_periods) loop
    period_type:=period->>'leave_type';
    if period_type not in ('E_L','C_L','R_H') then raise exception 'Choose E/L, C/L or R/H.'; end if;
    period_start:=(period->>'start_date')::date; period_end:=(period->>'end_date')::date;
    if period_start is null or period_end is null or period_end<period_start or extract(year from period_start)::integer<>policy.leave_year or extract(year from period_end)::integer<>policy.leave_year then raise exception 'Choose valid dates within the leave year.'; end if;
    if period_type='R_H' then
      if period_start<>period_end or not public.is_2027_restricted_holiday(period_start) then raise exception 'Choose one date from the 2027 R/H list.'; end if;
      total_rh:=total_rh+1;
    else
      period_days:=public.leave_chargeable_days(period_start,period_end);
      if period_days<1 then raise exception 'The selected period contains no chargeable leave days.'; end if;
      if period_type='E_L' then total_el:=total_el+period_days; else total_cl:=total_cl+period_days; end if;
    end if;
  end loop;
  if exists (
    select 1 from jsonb_array_elements(p_periods) as rh(period)
    join jsonb_array_elements(p_periods) as leave_period(period) on leave_period.period->>'leave_type' in ('E_L','C_L')
    where rh.period->>'leave_type'='R_H'
      and (rh.period->>'start_date')::date between (leave_period.period->>'start_date')::date and (leave_period.period->>'end_date')::date
  ) then raise exception 'An R/H date cannot overlap an E/L or C/L period.'; end if;
  if total_el>policy.el_quota or total_cl>policy.cl_quota then raise exception 'Selected periods exceed the annual E/L or C/L quota.' using errcode='22023'; end if;
  select coalesce(max(case when p.balance_year=policy.leave_year then p.base_el_used else 0 end),0),coalesce(max(case when p.balance_year=policy.leave_year then p.base_cl_used else 0 end),0)
    into base_el,base_cl from public.profiles p where upper(p.fno)=normalized_fno and p.role='USER' and p.status<>'INACTIVE' and p.deleted_at is null;
  select base_el+coalesce(sum(la.el_days) filter(where la.status in ('PENDING','SANCTIONED')),0),base_cl+coalesce(sum(la.cl_days) filter(where la.status in ('PENDING','SANCTIONED')),0),count(*) filter(where la.leave_type='R_H' and la.status in ('PENDING','SANCTIONED'))
    into used_el,used_cl,used_rh from public.leave_applications la where upper(la.fno)=normalized_fno and la.start_date>=make_date(policy.leave_year,1,1) and la.start_date<=make_date(policy.leave_year,12,31);
  if used_el+total_el>policy.el_quota or used_cl+total_cl>policy.cl_quota then raise exception 'Selected periods exceed the available E/L or C/L balance.' using errcode='22023'; end if;
  if used_rh+total_rh>2 then raise exception 'Each person may use up to two R/H days per year.' using errcode='22023'; end if;
  for period in select value from jsonb_array_elements(p_periods) loop
    application_id:=public.submit_guest_leave_with_trains(p_fno,p_rank,p_full_name,p_platoon,period->>'leave_type',(period->>'start_date')::date,(period->>'end_date')::date,p_contact,p_reason,p_ticket,coalesce(p_ticket_trains,'[]'::jsonb),p_onward_ticket_date,p_return_ticket,p_return_ticket_date,coalesce(p_return_trains,'[]'::jsonb));
    application_ids:=application_ids||jsonb_build_array(application_id);
  end loop;
  return application_ids;
end $$;

revoke all on function public.submit_leave(text,date,date,boolean,text,text,text,text,text) from public,anon;
grant execute on function public.submit_leave(text,date,date,boolean,text,text,text,text,text) to authenticated;
revoke all on function public.submit_guest_leave(text,text,text,text,text,date,date,text,text,boolean,text,text,text) from public,anon,authenticated;
grant execute on function public.submit_guest_leave(text,text,text,text,text,date,date,text,text,boolean,text,text,text) to service_role;
revoke all on function public.submit_guest_leave_batch(text,text,text,text,text,text,jsonb,boolean,jsonb,date,boolean,date,jsonb) from public,anon,authenticated;
grant execute on function public.submit_guest_leave_batch(text,text,text,text,text,text,jsonb,boolean,jsonb,date,boolean,date,jsonb) to service_role;
