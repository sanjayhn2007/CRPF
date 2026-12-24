alter table public.leave_applications
  add column if not exists application_group_id uuid;

create index if not exists leave_applications_application_group_idx
  on public.leave_applications (application_group_id)
  where application_group_id is not null;

-- One personnel member consumes one seat per leave-month even when a grouped
-- request contains multiple non-overlapping periods in that month.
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
  cutoff_for_year date;
  cutoff_month integer;
  cutoff_day integer;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  if p_status not in ('SANCTIONED', 'REJECTED') then raise exception 'Invalid decision'; end if;
  select * into a from public.leave_applications where id = p_id for update;
  if not found then raise exception 'Application not found'; end if;
  if a.status <> 'PENDING' then raise exception 'Application is no longer pending'; end if;
  select * into pol from public.leave_policy where id = true;
  if not found then raise exception 'Leave policy is not configured'; end if;
  perform pg_advisory_xact_lock(hashtext('leave-seat-cap-' || extract(year from a.start_date)::integer));

  cutoff_month := extract(month from pol.early_cutoff)::integer;
  cutoff_day := extract(day from pol.early_cutoff)::integer;
  if p_status = 'SANCTIONED' then
    for d in select generate_series(a.start_date, a.end_date, interval '1 day')::date loop
      select greatest(count(*)::integer, coalesce((pol.posted_strength ->> a.rank)::integer, 0)) into rank_total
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
      cutoff_for_year := make_date(extract(year from d)::integer, cutoff_month, 1);
      cutoff_for_year := cutoff_for_year + least(
        cutoff_day,
        extract(day from (cutoff_for_year + interval '1 month - 1 day'))::integer
      ) - 1;
      if date_trunc('month', d) = date_trunc('month', cutoff_for_year) then
        seg_start := case when d <= cutoff_for_year then date_trunc('month', cutoff_for_year)::date else cutoff_for_year + 1 end;
        seg_end := case when d <= cutoff_for_year then cutoff_for_year else (date_trunc('month', cutoff_for_year) + interval '1 month - 1 day')::date end;
        cap := case when d <= cutoff_for_year then pol.pre_june_seat_cap else pol.post_june_seat_cap end;
      else
        seg_start := date_trunc('month', d)::date;
        seg_end := (date_trunc('month', d) + interval '1 month - 1 day')::date;
        cap := case when d <= cutoff_for_year then pol.pre_june_seat_cap else pol.post_june_seat_cap end;
      end if;

      select count(distinct upper(la.fno)) into seat_count
      from public.leave_applications la
      where la.status = 'SANCTIONED'
        and upper(la.fno) <> upper(a.fno)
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
    jsonb_build_object('emergency_override', p_emergency_override, 'application_group_id', a.application_group_id)
  from public.profiles where id = auth.uid();

  return a;
end;
$$;

create or replace function public.admin_set_leave_group_status(
  p_application_group_id uuid,
  p_status text,
  p_remarks text default '',
  p_emergency_override boolean default false
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  member_id uuid;
  updated_count integer := 0;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  if p_status not in ('SANCTIONED', 'REJECTED') then raise exception 'Invalid decision'; end if;
  if p_application_group_id is null then raise exception 'Application group is required'; end if;
  if not exists (select 1 from public.leave_applications where application_group_id = p_application_group_id) then
    raise exception 'Application group not found';
  end if;
  if exists (select 1 from public.leave_applications where application_group_id = p_application_group_id and status <> 'PENDING') then
    raise exception 'The application group is no longer pending';
  end if;

  for member_id in
    select id from public.leave_applications
    where application_group_id = p_application_group_id
    order by start_date, id
  loop
    perform public.admin_set_leave_status(member_id, p_status, p_remarks, p_emergency_override);
    updated_count := updated_count + 1;
  end loop;
  return updated_count;
end;
$$;

revoke all on function public.admin_set_leave_group_status(uuid,text,text,boolean) from public, anon;
grant execute on function public.admin_set_leave_group_status(uuid,text,text,boolean) to authenticated;
