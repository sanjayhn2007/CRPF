-- Leave dates are requests for the OC to review. Do not reject a guest
-- application only because that Force Number already has a pending or
-- sanctioned application covering one or more of the same dates.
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

  -- Keep the per-person quota check, but allow overlap. Multiple applications
  -- for the same dates are intentionally left for admin review.
  perform pg_advisory_xact_lock(hashtext('public-leave-' || v_fno || '-' || v_leave_year));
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
