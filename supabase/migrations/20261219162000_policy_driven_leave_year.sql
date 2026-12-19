-- Leave year and quota values are operational configuration stored in leave_policy.
-- Keep the current policy row as-is while allowing authorized operators to update it.
alter table public.leave_policy
  alter column leave_year drop default,
  alter column el_quota drop default,
  alter column cl_quota drop default,
  alter column early_cutoff drop default,
  alter column pre_june_target drop default,
  alter column pre_june_seat_cap drop default,
  alter column post_june_seat_cap drop default,
  alter column posted_strength drop default,
  alter column minimum_present drop default;

alter table public.leave_policy
  drop constraint if exists leave_policy_leave_year_check,
  drop constraint if exists leave_policy_el_quota_check,
  drop constraint if exists leave_policy_cl_quota_check,
  drop constraint if exists leave_policy_pre_june_target_check,
  drop constraint if exists leave_policy_pre_june_seat_cap_check,
  drop constraint if exists leave_policy_post_june_seat_cap_check,
  add constraint leave_policy_year_valid check (leave_year between 2000 and 9999),
  add constraint leave_policy_quotas_valid check (el_quota > 0 and cl_quota > 0),
  add constraint leave_policy_targets_valid check (pre_june_target >= 0 and pre_june_seat_cap > 0 and post_june_seat_cap > 0),
  add constraint leave_policy_cutoff_in_year check (early_cutoff >= make_date(leave_year, 1, 1) and early_cutoff <= make_date(leave_year, 12, 31));

alter table public.leave_applications drop constraint if exists leave_2027_dates;
alter table public.leave_applications
  add constraint leave_dates_valid check (end_date >= start_date);

create or replace function public.enforce_active_leave_year()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  active_year integer;
begin
  select leave_year into active_year from public.leave_policy where id = true;
  if active_year is null then
    raise exception 'Leave policy is not configured';
  end if;
  if new.start_date < make_date(active_year, 1, 1) or new.end_date > make_date(active_year, 12, 31) then
    raise exception 'Leave dates must be within the active leave year (%)', active_year;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_active_leave_year() from public, anon, authenticated;
drop trigger if exists enforce_active_leave_year on public.leave_applications;
create trigger enforce_active_leave_year
before insert or update of start_date, end_date on public.leave_applications
for each row execute function public.enforce_active_leave_year();

comment on column public.leave_policy.leave_year is 'Active leave year. User interface and database date checks read this value.';

alter table public.profiles add column balance_year integer;
update public.profiles set balance_year = (select leave_year from public.leave_policy where id = true);
alter table public.profiles alter column balance_year set not null;

create or replace function public.set_profile_balance_year()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select leave_year into new.balance_year from public.leave_policy where id = true;
  if new.balance_year is null then
    raise exception 'Leave policy is not configured';
  end if;
  return new;
end;
$$;

revoke all on function public.set_profile_balance_year() from public, anon, authenticated;
drop trigger if exists set_profile_balance_year on public.profiles;
create trigger set_profile_balance_year
before insert on public.profiles
for each row execute function public.set_profile_balance_year();

create or replace function public.submit_leave(
  p_type text, p_start date, p_end date, p_ticket boolean default false,
  p_ticket_mode text default null, p_ticket_from text default null, p_ticket_to text default null,
  p_contact text default '', p_reason text default ''
) returns public.leave_applications
language plpgsql security definer set search_path = '' as $$
declare p public.profiles%rowtype; pol public.leave_policy%rowtype; result public.leave_applications%rowtype;
  used_el integer; used_cl integer; new_el integer; new_cl integer;
begin
  select * into p from public.profiles where id = auth.uid() and status='ACTIVE' and deleted_at is null;
  if not found then raise exception 'Active personnel account required'; end if;
  select * into pol from public.leave_policy where id=true;
  if not found then raise exception 'Leave policy is not configured'; end if;
  if p_type not in ('E_L','C_L','E_L_CL','R_H','MEDICAL_LKD','PATERNITY_SPL') then raise exception 'Invalid leave type'; end if;
  if p_start < make_date(pol.leave_year,1,1) or p_end > make_date(pol.leave_year,12,31) or p_end < p_start then raise exception 'Leave dates must be within the leave year'; end if;
  if (p_end-p_start+1) > pol.el_quota + pol.cl_quota then raise exception 'Leave period exceeds annual quota'; end if;
  if p_ticket and (p_ticket_mode is null or nullif(trim(p_ticket_from),'') is null or nullif(trim(p_ticket_to),'') is null) then raise exception 'Provide ticket mode and route'; end if;
  new_el := case p_type when 'E_L' then p_end-p_start+1 when 'E_L_CL' then greatest(0,p_end-p_start+1-5) else 0 end;
  new_cl := case p_type when 'C_L' then p_end-p_start+1 when 'E_L_CL' then least(5,p_end-p_start+1) else 0 end;
  select case when p.balance_year=pol.leave_year then p.base_el_used else 0 end + coalesce(sum(el_days) filter (where status='SANCTIONED'),0),
         case when p.balance_year=pol.leave_year then p.base_cl_used else 0 end + coalesce(sum(cl_days) filter (where status='SANCTIONED'),0)
  into used_el, used_cl from public.leave_applications where profile_id=p.id and start_date>=make_date(pol.leave_year,1,1) and start_date<=make_date(pol.leave_year,12,31);
  if used_el + new_el > pol.el_quota or used_cl + new_cl > pol.cl_quota then raise exception 'Requested leave exceeds available E/L or C/L balance'; end if;
  insert into public.leave_applications(profile_id,fno,rank,full_name,platoon,leave_type,start_date,end_date,govt_ticket,ticket_mode,ticket_from,ticket_to,contact,reason)
    values(p.id,p.fno,p.rank,p.full_name,p.platoon,p_type,p_start,p_end,p_ticket,p_ticket_mode,nullif(trim(p_ticket_from),''),nullif(trim(p_ticket_to),''),left(trim(p_contact),40),left(trim(p_reason),1000)) returning * into result;
  return result;
end $$;

create or replace function public.admin_decide_request(p_id uuid,p_status text,p_remarks text default '',p_reply text default '') returns public.requests
language plpgsql security definer set search_path = '' as $$
declare r public.requests%rowtype; app_id uuid; a public.leave_applications%rowtype; pol public.leave_policy%rowtype;
  base_el integer; base_cl integer; used_el integer; used_cl integer; new_el integer; new_cl integer; new_start date; new_end date;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  if p_status not in ('APPROVED','REJECTED','REPLIED','CLOSED') then raise exception 'Invalid request action'; end if;
  select * into r from public.requests where id=p_id for update;
  if not found or r.status not in ('OPEN','REPLIED') then raise exception 'Request is not open'; end if;
  if p_status='APPROVED' then
    case r.request_type
      when 'PROFILE_CORRECTION' then
        update public.profiles set full_name=case when r.payload->>'field'='Name' then left(trim(r.payload->>'value'),120) else full_name end,
          rank=case when r.payload->>'field'='Rank' then r.payload->>'value' else rank end,
          platoon=case when r.payload->>'field'='Platoon' then left(trim(r.payload->>'value'),40) else platoon end,updated_at=now()
          where id=r.profile_id and r.payload->>'field' in ('Name','Rank','Platoon');
        if not found then raise exception 'Profile correction is invalid'; end if;
      when 'LEAVE_CHANGE' then
        app_id:=(r.payload->>'application_id')::uuid;
        select * into a from public.leave_applications where id=app_id and profile_id=r.profile_id and status='PENDING' for update;
        if not found then raise exception 'Pending application could not be changed'; end if;
        if coalesce((r.payload->>'cancel')::boolean,false) then
          update public.leave_applications set status='CANCELLED',updated_at=now() where id=app_id;
        else
          new_start:=(r.payload->>'start_date')::date; new_end:=(r.payload->>'end_date')::date;
          select * into pol from public.leave_policy where id=true;
          if new_start<make_date(pol.leave_year,1,1) or new_end>make_date(pol.leave_year,12,31) or new_end<new_start or new_end-new_start+1>pol.el_quota+pol.cl_quota then raise exception 'Requested date range is invalid'; end if;
          new_el:=case a.leave_type when 'E_L' then new_end-new_start+1 when 'E_L_CL' then greatest(0,new_end-new_start+1-5) else 0 end;
          new_cl:=case a.leave_type when 'C_L' then new_end-new_start+1 when 'E_L_CL' then least(5,new_end-new_start+1) else 0 end;
          select case when balance_year=pol.leave_year then base_el_used else 0 end,
                 case when balance_year=pol.leave_year then base_cl_used else 0 end into base_el,base_cl from public.profiles where id=r.profile_id;
          select base_el+coalesce(sum(el_days) filter(where status='SANCTIONED'),0),base_cl+coalesce(sum(cl_days) filter(where status='SANCTIONED'),0) into used_el,used_cl
            from public.leave_applications where profile_id=r.profile_id and id<>app_id and start_date>=make_date(pol.leave_year,1,1) and start_date<=make_date(pol.leave_year,12,31);
          if used_el+new_el>pol.el_quota or used_cl+new_cl>pol.cl_quota then raise exception 'Modified dates exceed available leave balance'; end if;
          update public.leave_applications set start_date=new_start,end_date=new_end,updated_at=now() where id=app_id;
        end if;
      when 'BALANCE_CORRECTION' then
        select * into pol from public.leave_policy where id=true;
        if (r.payload->>'leave_type') not in ('E_L','C_L') or abs((r.payload->>'days')::integer)>pol.el_quota+pol.cl_quota then raise exception 'Invalid balance adjustment'; end if;
        update public.profiles set balance_year=pol.leave_year,
          base_el_used=case when r.payload->>'leave_type'='E_L' then greatest(0,(case when balance_year=pol.leave_year then base_el_used else 0 end)+(r.payload->>'days')::integer) else case when balance_year=pol.leave_year then base_el_used else 0 end end,
          base_cl_used=case when r.payload->>'leave_type'='C_L' then greatest(0,(case when balance_year=pol.leave_year then base_cl_used else 0 end)+(r.payload->>'days')::integer) else case when balance_year=pol.leave_year then base_cl_used else 0 end end,
          base_pre_june_days=case when balance_year=pol.leave_year then base_pre_june_days else 0 end,updated_at=now() where id=r.profile_id;
      when 'TICKET_CHANGE' then
        app_id:=(r.payload->>'application_id')::uuid;
        update public.leave_applications set govt_ticket=true,ticket_mode=r.payload->>'ticket_mode',ticket_from=left(r.payload->>'ticket_from',100),ticket_to=left(r.payload->>'ticket_to',100),updated_at=now()
          where id=app_id and profile_id=r.profile_id and status in ('PENDING','SANCTIONED');
        if not found then raise exception 'Application could not be updated'; end if;
      when 'PASSWORD_RESET','GENERAL_QUERY','ACCOUNT_ACCESS' then null;
      else raise exception 'Request type is not supported';
    end case;
  end if;
  update public.requests set status=p_status,admin_remarks=left(coalesce(p_remarks,''),2000),decided_by=auth.uid(),decided_at=now(),updated_at=now(),
    thread=thread||jsonb_build_array(jsonb_build_object('by','ADMIN','message',left(coalesce(nullif(p_reply,''),p_remarks,''),2000),'at',now()))
    where id=p_id returning * into r;
  insert into public.audit_log(actor,actor_fno,action,target,before_data,after_data,metadata) select auth.uid(),fno,'REQUEST_'||p_status,
    coalesce(r.profile_id::text,r.payload->>'fno',p_id::text),jsonb_build_object('request_id',p_id,'type',r.request_type),
    jsonb_build_object('status',p_status,'remarks',r.admin_remarks,'payload',r.payload),jsonb_build_object('request_id',p_id) from public.profiles where id=auth.uid();
  return r;
end $$;
