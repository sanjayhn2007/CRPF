-- Personnel use a public application form; only command administrators sign in.
-- Existing authenticated profile rows are retained for admin identity and history.
alter table public.profiles drop constraint if exists profiles_id_fkey;
alter table public.leave_applications alter column profile_id drop not null;
drop trigger if exists on_auth_personnel_signup on auth.users;

-- Legacy user Auth identities must not read or mutate personnel records through the Data API.
drop policy if exists policy_read_authenticated on public.leave_policy;
create policy policy_read_admin on public.leave_policy for select to authenticated using (public.is_admin());
drop policy if exists profiles_self_or_admin_read on public.profiles;
create policy profiles_admin_read on public.profiles for select to authenticated using (public.is_admin());
drop policy if exists applications_self_or_admin_read on public.leave_applications;
create policy applications_admin_read on public.leave_applications for select to authenticated using (public.is_admin());
drop policy if exists requests_self_or_admin_read on public.requests;
create policy requests_admin_read on public.requests for select to authenticated using (public.is_admin());
drop policy if exists requests_user_insert on public.requests;
revoke insert on public.requests from authenticated;
revoke all on function public.submit_leave(text,date,date,boolean,text,text,text,text,text),
  public.cancel_my_leave(uuid), public.reply_my_request(uuid,text)
  from public, anon, authenticated;
comment on table public.leave_policy is 'Operational leave quotas, staffing and seat caps for the configured active leave year.';

alter table public.leave_applications
  drop constraint if exists no_overlapping_guest_leave;
alter table public.leave_applications
  add constraint no_overlapping_guest_leave
  exclude using gist (
    upper(fno) with =,
    daterange(start_date, end_date, '[]') with &&
  ) where (profile_id is null and status in ('PENDING', 'SANCTIONED'));

create or replace function public.admin_set_leave_status(
  p_id uuid,
  p_status text,
  p_remarks text default '',
  p_emergency_override boolean default false
) returns public.leave_applications
language plpgsql security definer set search_path = '' as $$
declare
  a public.leave_applications%rowtype;
  pol public.leave_policy%rowtype;
  seg_start date;
  seg_end date;
  cap integer;
  d date;
  seat_count integer;
  rank_total integer;
  on_leave integer;
  min_present integer;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  if p_status not in ('SANCTIONED', 'REJECTED') then raise exception 'Invalid decision'; end if;
  select * into a from public.leave_applications where id = p_id for update;
  if not found then raise exception 'Application not found'; end if;
  if a.status <> 'PENDING' then raise exception 'Application is no longer pending'; end if;
  select * into pol from public.leave_policy where id = true;
  if not found then raise exception 'Leave policy is not configured'; end if;
  perform pg_advisory_xact_lock(hashtext('leave-seat-cap-' || pol.leave_year));

  if p_status = 'SANCTIONED' then
    for d in select generate_series(a.start_date, a.end_date, interval '1 day')::date loop
      select greatest(
        count(*)::integer,
        coalesce((pol.posted_strength ->> a.rank)::integer, 0)
      ) into rank_total
      from public.profiles
      where status = 'ACTIVE' and deleted_at is null and role = 'USER' and rank = a.rank;

      select count(distinct upper(la.fno)) into on_leave
      from public.leave_applications la
      where la.status = 'SANCTIONED' and la.rank = a.rank
        and la.start_date <= d and la.end_date >= d
        and (la.profile_id is null or exists (
          select 1 from public.profiles pr
          where pr.id = la.profile_id and pr.status = 'ACTIVE' and pr.deleted_at is null
        ));

      select coalesce((pol.minimum_present ->> a.rank)::integer, 0) into min_present;
      if rank_total - on_leave - 1 < min_present and not p_emergency_override then
        raise exception 'Rank minimum would be breached for % on %', a.rank, d;
      end if;
    end loop;

    for d in select generate_series(a.start_date, a.end_date, interval '1 day')::date loop
      if date_trunc('month', d) = date_trunc('month', pol.early_cutoff) then
        seg_start := case when d <= pol.early_cutoff then date_trunc('month', pol.early_cutoff)::date else pol.early_cutoff + 1 end;
        seg_end := case when d <= pol.early_cutoff then pol.early_cutoff else (date_trunc('month', pol.early_cutoff) + interval '1 month - 1 day')::date end;
        cap := case when d <= pol.early_cutoff then pol.pre_june_seat_cap else pol.post_june_seat_cap end;
      else
        seg_start := date_trunc('month', d)::date;
        seg_end := (date_trunc('month', d) + interval '1 month - 1 day')::date;
        cap := case when d <= pol.early_cutoff then pol.pre_june_seat_cap else pol.post_june_seat_cap end;
      end if;

      select count(distinct upper(la.fno)) into seat_count
      from public.leave_applications la
      where la.status = 'SANCTIONED'
        and la.start_date <= seg_end and la.end_date >= seg_start
        and (la.profile_id is null or exists (
          select 1 from public.profiles pr
          where pr.id = la.profile_id and pr.status = 'ACTIVE' and pr.deleted_at is null
        ));
      if seat_count >= cap and not p_emergency_override then
        raise exception 'Coy seat cap of % would be exceeded in %', cap, to_char(d, 'Mon');
      end if;
    end loop;
  end if;

  update public.leave_applications
  set status = p_status, remarks = left(coalesce(p_remarks, ''), 1000), action_by = auth.uid(), action_at = now(), updated_at = now()
  where id = p_id returning * into a;

  insert into public.audit_log(actor, actor_fno, action, target, before_data, after_data, metadata)
  select auth.uid(), fno, 'LEAVE_' || p_status, a.fno,
    jsonb_build_object('application_id', p_id, 'status', 'PENDING'),
    jsonb_build_object('status', p_status, 'remarks', left(coalesce(p_remarks, ''), 1000)),
    jsonb_build_object('emergency_override', p_emergency_override)
  from public.profiles where id = auth.uid();

  return a;
end;
$$;

create or replace function public.submit_guest_leave(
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
  p_ticket_to text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_fno text := upper(trim(coalesce(p_fno, '')));
  v_rank text := upper(trim(coalesce(p_rank, '')));
  v_name text := trim(coalesce(p_full_name, ''));
  v_platoon text := trim(coalesce(p_platoon, ''));
  v_contact text := trim(coalesce(p_contact, ''));
  v_type text := upper(trim(coalesce(p_leave_type, '')));
  pol public.leave_policy%rowtype;
  inserted_id uuid;
  used_el integer;
  used_cl integer;
  base_el integer := 0;
  base_cl integer := 0;
  days_requested integer;
  new_el integer;
  new_cl integer;
begin
  if v_fno !~ '^[A-Z0-9/-]{1,24}$' then raise exception 'Enter a valid Force Number'; end if;
  if v_rank not in ('INSP', 'SI', 'ASI', 'HC', 'CT') then raise exception 'Choose a valid rank'; end if;
  if length(v_name) not between 2 and 120 then raise exception 'Enter your full name'; end if;
  if length(v_platoon) > 40 then raise exception 'Platoon name is too long'; end if;
  if v_contact !~ '^[+]?[0-9 ()-]{7,20}$' then raise exception 'Enter a valid contact number'; end if;
  if v_type not in ('E_L', 'C_L', 'E_L_CL', 'R_H', 'MEDICAL_LKD', 'PATERNITY_SPL') then raise exception 'Choose a valid leave type'; end if;
  if p_end is null or p_start is null or p_end < p_start then raise exception 'Choose valid leave dates'; end if;
  if length(coalesce(p_reason, '')) > 1000 then raise exception 'The reason is too long'; end if;
  if p_ticket and (
    p_ticket_mode not in ('RAIL', 'AIR', 'BUS')
    or nullif(trim(coalesce(p_ticket_from, '')), '') is null
    or nullif(trim(coalesce(p_ticket_to, '')), '') is null
  ) then raise exception 'Enter the ticket mode and route'; end if;

  select * into pol from public.leave_policy where id = true;
  if not found then raise exception 'Leave policy is not configured'; end if;
  if p_start < make_date(pol.leave_year, 1, 1) or p_end > make_date(pol.leave_year, 12, 31) then
    raise exception 'Leave dates must be within the active leave year';
  end if;
  days_requested := p_end - p_start + 1;
  if days_requested > pol.el_quota + pol.cl_quota then raise exception 'Requested leave exceeds the maximum allowed days'; end if;

  new_el := case v_type when 'E_L' then days_requested when 'E_L_CL' then greatest(0, days_requested - 5) else 0 end;
  new_cl := case v_type when 'C_L' then days_requested when 'E_L_CL' then least(5, days_requested) else 0 end;

  perform pg_advisory_xact_lock(hashtext('public-leave-' || v_fno));
  if exists (
    select 1 from public.leave_applications la
    where upper(la.fno) = v_fno and la.status in ('PENDING', 'SANCTIONED')
      and la.start_date <= p_end and la.end_date >= p_start
  ) then raise exception 'You already have an application for dates that overlap this range'; end if;

  select coalesce(max(case when p.balance_year = pol.leave_year then p.base_el_used else 0 end), 0),
    coalesce(max(case when p.balance_year = pol.leave_year then p.base_cl_used else 0 end), 0)
  into base_el, base_cl from public.profiles p
  where upper(p.fno) = v_fno and p.role = 'USER' and p.status <> 'INACTIVE' and p.deleted_at is null;

  select base_el + coalesce(sum(el_days) filter (where status = 'SANCTIONED'), 0),
    base_cl + coalesce(sum(cl_days) filter (where status = 'SANCTIONED'), 0)
  into used_el, used_cl from public.leave_applications la
  where upper(la.fno) = v_fno and la.start_date >= make_date(pol.leave_year, 1, 1)
    and la.start_date <= make_date(pol.leave_year, 12, 31);
  if used_el + new_el > pol.el_quota or used_cl + new_cl > pol.cl_quota then
    raise exception 'Requested leave exceeds the available leave balance';
  end if;

  insert into public.leave_applications(
    profile_id, fno, rank, full_name, platoon, leave_type, start_date, end_date,
    govt_ticket, ticket_mode, ticket_from, ticket_to, contact, reason
  ) values (
    null, v_fno, v_rank, v_name, v_platoon, v_type, p_start, p_end,
    coalesce(p_ticket, false), case when p_ticket then p_ticket_mode else null end,
    case when p_ticket then left(trim(p_ticket_from), 100) else null end,
    case when p_ticket then left(trim(p_ticket_to), 100) else null end,
    v_contact, left(trim(coalesce(p_reason, '')), 1000)
  ) returning id into inserted_id;

  return inserted_id;
end;
$$;

revoke all on function public.submit_guest_leave(text,text,text,text,text,date,date,text,text,boolean,text,text,text)
  from public, anon, authenticated;
grant execute on function public.submit_guest_leave(text,text,text,text,text,date,date,text,text,boolean,text,text,text)
  to service_role;

comment on function public.submit_guest_leave(text,text,text,text,text,date,date,text,text,boolean,text,text,text)
  is 'Validates and records an unauthenticated personnel leave application; callable only through the service-role edge function.';
