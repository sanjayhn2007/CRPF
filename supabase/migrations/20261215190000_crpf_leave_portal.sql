-- CRPF Coy Leave portal, 2027.  All dates and quota policy are server checked.
create extension if not exists btree_gist with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;
create table if not exists private.bootstrap_guard (
  id boolean primary key default true check (id),
  secret_hash text not null,
  consumed_at timestamptz
);
revoke all on private.bootstrap_guard from public, anon, authenticated, service_role;

create table public.leave_policy (
  id boolean primary key default true check (id),
  leave_year integer not null default 2027 check (leave_year = 2027),
  el_quota integer not null default 60 check (el_quota = 60),
  cl_quota integer not null default 15 check (cl_quota = 15),
  early_cutoff date not null default date '2027-06-15',
  pre_june_target integer not null default 23 check (pre_june_target = 23),
  pre_june_seat_cap integer not null default 14 check (pre_june_seat_cap = 14),
  post_june_seat_cap integer not null default 18 check (post_june_seat_cap = 18),
  posted_strength jsonb not null default '{"INSP":3,"SI":8,"ASI":9,"HC":33,"CT":55}'::jsonb,
  minimum_present jsonb not null default '{"INSP":2,"SI":4,"ASI":5,"HC":17,"CT":28}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.leave_policy(id) values (true) on conflict (id) do nothing;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  fno text not null unique check (fno ~ '^[A-Za-z0-9/-]{1,24}$'),
  rank text not null check (rank in ('INSP','SI','ASI','HC','CT')),
  full_name text not null check (length(trim(full_name)) between 2 and 120),
  platoon text not null default '' check (length(platoon) <= 40),
  role text not null default 'USER' check (role in ('USER','ADMIN')),
  status text not null default 'ACTIVE' check (status in ('ACTIVE','INACTIVE','PENDING','LOCKED')),
  base_el_used integer not null default 0 check (base_el_used >= 0),
  base_cl_used integer not null default 0 check (base_cl_used >= 0),
  force_change_password boolean not null default false,
  failed_login_attempts integer not null default 0 check (failed_login_attempts between 0 and 5),
  locked_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.leave_applications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete restrict,
  fno text not null,
  rank text not null check (rank in ('INSP','SI','ASI','HC','CT')),
  full_name text not null,
  platoon text not null default '',
  leave_type text not null check (leave_type in ('E_L','C_L','E_L_CL','R_H','MEDICAL_LKD','PATERNITY_SPL')),
  start_date date not null,
  end_date date not null,
  days integer generated always as (end_date - start_date + 1) stored,
  el_days integer generated always as (
    case leave_type when 'E_L' then end_date-start_date+1
      when 'E_L_CL' then greatest(0,end_date-start_date+1-5) else 0 end
  ) stored,
  cl_days integer generated always as (
    case leave_type when 'C_L' then end_date-start_date+1
      when 'E_L_CL' then least(5,end_date-start_date+1) else 0 end
  ) stored,
  govt_ticket boolean not null default false,
  ticket_mode text check (ticket_mode in ('RAIL','AIR','BUS')),
  ticket_from text check (length(ticket_from) <= 100),
  ticket_to text check (length(ticket_to) <= 100),
  contact text not null default '' check (length(contact) <= 40),
  reason text not null default '' check (length(reason) <= 1000),
  status text not null default 'PENDING' check (status in ('PENDING','SANCTIONED','REJECTED','CANCELLED')),
  remarks text not null default '' check (length(remarks) <= 1000),
  action_by uuid references public.profiles(id),
  action_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leave_2027_dates check (start_date >= date '2027-01-01' and end_date <= date '2027-12-31' and end_date >= start_date),
  constraint leave_ticket_details check (not govt_ticket or (ticket_mode is not null and nullif(trim(ticket_from),'') is not null and nullif(trim(ticket_to),'') is not null))
);
alter table public.leave_applications add constraint no_overlapping_live_leave
  exclude using gist (profile_id with =, daterange(start_date,end_date,'[]') with &&)
  where (status in ('PENDING','SANCTIONED'));
create index leave_applications_start_status_idx on public.leave_applications(start_date,status);
create index leave_applications_profile_created_idx on public.leave_applications(profile_id,created_at desc);

create table public.requests (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles(id) on delete restrict,
  request_type text not null check (request_type in ('PROFILE_CORRECTION','PASSWORD_RESET','LEAVE_CHANGE','BALANCE_CORRECTION','TICKET_CHANGE','ACCOUNT_ACCESS','GENERAL_QUERY')),
  payload jsonb not null default '{}'::jsonb,
  reason text not null default '' check (length(reason) <= 2000),
  status text not null default 'OPEN' check (status in ('OPEN','APPROVED','REJECTED','REPLIED','CLOSED')),
  admin_remarks text not null default '' check (length(admin_remarks) <= 2000),
  thread jsonb not null default '[]'::jsonb check (jsonb_typeof(thread) = 'array'),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint request_account_scope check ((request_type = 'ACCOUNT_ACCESS' and profile_id is null) or (request_type <> 'ACCOUNT_ACCESS' and profile_id is not null))
);
create index requests_status_created_idx on public.requests(status,created_at desc);
create index requests_profile_created_idx on public.requests(profile_id,created_at desc);
create unique index requests_open_account_fno_unique on public.requests((upper(payload->>'fno'))) where request_type='ACCOUNT_ACCESS' and status='OPEN';

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor uuid references public.profiles(id),
  actor_fno text,
  action text not null,
  target text not null default '',
  before_data jsonb,
  after_data jsonb,
  metadata jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index audit_log_at_idx on public.audit_log(at desc);

create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.status = 'ACTIVE' and p.deleted_at is null)
$$;
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'ADMIN' and p.status = 'ACTIVE' and p.deleted_at is null)
$$;
revoke all on function public.is_active_user(), public.is_admin() from public, anon;
grant execute on function public.is_active_user(), public.is_admin() to authenticated;
do $$ begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    execute 'revoke all on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end $$;

alter table public.leave_policy enable row level security;
alter table public.profiles enable row level security;
alter table public.leave_applications enable row level security;
alter table public.requests enable row level security;
alter table public.audit_log enable row level security;

create policy policy_read_authenticated on public.leave_policy for select to authenticated using (public.is_active_user());
create policy profiles_self_or_admin_read on public.profiles for select to authenticated using (id = (select auth.uid()) or public.is_admin());
create policy applications_self_or_admin_read on public.leave_applications for select to authenticated using ((profile_id = (select auth.uid()) and public.is_active_user()) or public.is_admin());
create policy requests_self_or_admin_read on public.requests for select to authenticated using ((profile_id = (select auth.uid()) and public.is_active_user()) or public.is_admin());
create policy requests_user_insert on public.requests for insert to authenticated with check (
  profile_id = (select auth.uid()) and request_type <> 'ACCOUNT_ACCESS' and status = 'OPEN'
  and coalesce(admin_remarks,'')='' and thread='[]'::jsonb and decided_by is null and decided_at is null and public.is_active_user()
);
create policy audit_admin_read on public.audit_log for select to authenticated using (public.is_admin());

revoke all on public.profiles, public.leave_applications, public.requests, public.audit_log, public.leave_policy from anon, authenticated;
grant select on public.profiles, public.leave_applications, public.requests, public.leave_policy, public.audit_log to authenticated;
grant insert on public.requests to authenticated;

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
  select p.base_el_used + coalesce(sum(el_days) filter (where status='SANCTIONED'),0),
         p.base_cl_used + coalesce(sum(cl_days) filter (where status='SANCTIONED'),0)
  into used_el, used_cl from public.leave_applications where profile_id=p.id;
  if used_el + new_el > pol.el_quota or used_cl + new_cl > pol.cl_quota then raise exception 'Requested leave exceeds available E/L or C/L balance'; end if;
  insert into public.leave_applications(profile_id,fno,rank,full_name,platoon,leave_type,start_date,end_date,govt_ticket,ticket_mode,ticket_from,ticket_to,contact,reason)
    values(p.id,p.fno,p.rank,p.full_name,p.platoon,p_type,p_start,p_end,p_ticket,p_ticket_mode,nullif(trim(p_ticket_from),''),nullif(trim(p_ticket_to),''),left(trim(p_contact),40),left(trim(p_reason),1000)) returning * into result;
  return result;
end $$;

create or replace function public.cancel_my_leave(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.leave_applications set status='CANCELLED', updated_at=now()
  where id=p_id and profile_id=auth.uid() and status='PENDING';
  if not found then raise exception 'Only your pending application can be cancelled'; end if;
end $$;

create or replace function public.reply_my_request(p_id uuid,p_message text) returns public.requests
language plpgsql security definer set search_path = '' as $$
declare r public.requests%rowtype;
begin
  if not public.is_active_user() then raise exception 'Active personnel account required'; end if;
  if length(trim(coalesce(p_message,'')))=0 or length(p_message)>2000 then raise exception 'Reply must be between 1 and 2000 characters'; end if;
  update public.requests set status='OPEN',updated_at=now(),thread=thread||jsonb_build_array(jsonb_build_object('by','USER','message',left(trim(p_message),2000),'at',now()))
  where id=p_id and profile_id=auth.uid() and status in('OPEN','REPLIED') returning * into r;
  if not found then raise exception 'Request is no longer open'; end if;
  return r;
end $$;
revoke all on function public.reply_my_request(uuid,text) from public,anon;
grant execute on function public.reply_my_request(uuid,text) to authenticated;

create or replace function public.admin_set_leave_status(p_id uuid,p_status text,p_remarks text default '',p_emergency_override boolean default false) returns public.leave_applications
language plpgsql security definer set search_path = '' as $$
declare a public.leave_applications%rowtype; pol public.leave_policy%rowtype; seg_start date; seg_end date; cap integer; d date; seat_count integer; rank_total integer; on_leave integer; min_present integer;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  if p_status not in ('SANCTIONED','REJECTED') then raise exception 'Invalid decision'; end if;
  select * into a from public.leave_applications where id=p_id for update;
  if not found then raise exception 'Application not found'; end if;
  if a.status <> 'PENDING' then raise exception 'Application is no longer pending'; end if;
  select * into pol from public.leave_policy where id=true;
  if not found then raise exception 'Leave policy is not configured'; end if;
  perform pg_advisory_xact_lock(hashtext('leave-seat-cap-'||pol.leave_year));
  if p_status='SANCTIONED' then
    for d in select generate_series(a.start_date,a.end_date,interval '1 day')::date loop
      select count(*) into rank_total from public.profiles where status='ACTIVE' and deleted_at is null and rank=a.rank;
      select count(distinct la.profile_id) into on_leave from public.leave_applications la join public.profiles pr on pr.id=la.profile_id
        where la.status='SANCTIONED' and la.rank=a.rank and la.start_date<=d and la.end_date>=d and pr.status='ACTIVE' and pr.deleted_at is null;
      select (minimum_present->>a.rank)::integer into min_present from public.leave_policy where id=true;
      if rank_total - on_leave - 1 < min_present and not p_emergency_override then
        raise exception 'Rank minimum would be breached for % on %',a.rank,d;
      end if;
    end loop;
    for d in select generate_series(a.start_date,a.end_date,interval '1 day')::date loop
      if date_trunc('month',d)=date_trunc('month',pol.early_cutoff) then
        seg_start:=case when d<=pol.early_cutoff then date_trunc('month',pol.early_cutoff)::date else pol.early_cutoff+1 end;
        seg_end:=case when d<=pol.early_cutoff then pol.early_cutoff else (date_trunc('month',pol.early_cutoff)+interval '1 month - 1 day')::date end;
        cap:=case when d<=pol.early_cutoff then pol.pre_june_seat_cap else pol.post_june_seat_cap end;
      else
        seg_start:=date_trunc('month',d)::date; seg_end:=(date_trunc('month',d)+interval '1 month - 1 day')::date;
        cap:=case when d<=pol.early_cutoff then pol.pre_june_seat_cap else pol.post_june_seat_cap end;
      end if;
      select count(distinct la.profile_id) into seat_count from public.leave_applications la
        where la.status='SANCTIONED' and la.start_date<=seg_end and la.end_date>=seg_start;
      if seat_count>=cap and not p_emergency_override then raise exception 'Coy seat cap of % would be exceeded in %',cap,to_char(d,'Mon'); end if;
    end loop;
  end if;
  update public.leave_applications set status=p_status,remarks=left(coalesce(p_remarks,''),1000),action_by=auth.uid(),action_at=now(),updated_at=now() where id=p_id returning * into a;
  insert into public.audit_log(actor,actor_fno,action,target,before_data,after_data,metadata) select auth.uid(),fno,'LEAVE_'||p_status,a.fno,
    jsonb_build_object('application_id',p_id,'status','PENDING'),jsonb_build_object('status',p_status,'remarks',left(coalesce(p_remarks,''),1000)),
    jsonb_build_object('emergency_override',p_emergency_override) from public.profiles where id=auth.uid();
  return a;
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
          select base_el_used,base_cl_used into base_el,base_cl from public.profiles where id=r.profile_id;
          select base_el+coalesce(sum(el_days) filter(where status='SANCTIONED'),0),base_cl+coalesce(sum(cl_days) filter(where status='SANCTIONED'),0) into used_el,used_cl
            from public.leave_applications where profile_id=r.profile_id and id<>app_id;
          if used_el+new_el>pol.el_quota or used_cl+new_cl>pol.cl_quota then raise exception 'Modified dates exceed available leave balance'; end if;
          update public.leave_applications set start_date=new_start,end_date=new_end,updated_at=now() where id=app_id;
        end if;
      when 'BALANCE_CORRECTION' then
        select * into pol from public.leave_policy where id=true;
        if (r.payload->>'leave_type') not in ('E_L','C_L') or abs((r.payload->>'days')::integer)>pol.el_quota+pol.cl_quota then raise exception 'Invalid balance adjustment'; end if;
        update public.profiles set base_el_used=case when r.payload->>'leave_type'='E_L' then greatest(0,base_el_used+(r.payload->>'days')::integer) else base_el_used end,
          base_cl_used=case when r.payload->>'leave_type'='C_L' then greatest(0,base_cl_used+(r.payload->>'days')::integer) else base_cl_used end,updated_at=now() where id=r.profile_id;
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

create or replace function public.bootstrap_admin_profile(p_uid uuid,p_fno text,p_rank text,p_name text,p_platoon text default '') returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('crpf-first-admin'));
  if exists(select 1 from public.profiles where role='ADMIN' and status='ACTIVE' and deleted_at is null) then raise exception 'An active admin already exists'; end if;
  insert into public.profiles(id,fno,rank,full_name,platoon,role,status,force_change_password)
  values(p_uid,upper(trim(p_fno)),p_rank,left(trim(p_name),120),left(coalesce(p_platoon,''),40),'ADMIN','ACTIVE',false);
end $$;

create or replace function public.consume_bootstrap_token(p_token text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update private.bootstrap_guard set consumed_at=now()
  where id=true and consumed_at is null and secret_hash=extensions.crypt(p_token,secret_hash);
  return found;
end $$;
revoke all on function public.consume_bootstrap_token(text) from public, anon, authenticated;
grant execute on function public.consume_bootstrap_token(text) to service_role;

revoke all on function public.submit_leave(text,date,date,boolean,text,text,text,text,text), public.cancel_my_leave(uuid), public.admin_set_leave_status(uuid,text,text,boolean), public.admin_decide_request(uuid,text,text,text), public.bootstrap_admin_profile(uuid,text,text,text,text) from public, anon;
grant execute on function public.submit_leave(text,date,date,boolean,text,text,text,text,text), public.cancel_my_leave(uuid), public.admin_set_leave_status(uuid,text,text,boolean), public.admin_decide_request(uuid,text,text,text) to authenticated;
grant execute on function public.bootstrap_admin_profile(uuid,text,text,text,text) to service_role;
-- bootstrap_admin_profile is service-key only and cannot be called by web sessions.

create or replace function public.record_failed_login(p_fno text,p_locked boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  select id into uid from public.profiles where fno=upper(trim(p_fno)) and status in ('ACTIVE','LOCKED');
  if uid is null then
    insert into public.audit_log(actor,actor_fno,action,target) values(null,left(upper(trim(p_fno)),24),'FAILED_LOGIN_UNKNOWN','');
    return;
  end if;
  update public.profiles set failed_login_attempts=least(5,failed_login_attempts+1),
    status=case when failed_login_attempts+1>=5 then 'LOCKED' else status end,
    locked_at=case when failed_login_attempts+1>=5 then now() else locked_at end,updated_at=now() where id=uid;
  insert into public.audit_log(actor,actor_fno,action,target) values(null,upper(trim(p_fno)),case when p_locked or (select status='LOCKED' from public.profiles where id=uid) then 'FAILED_LOGIN_LOCKED' else 'FAILED_LOGIN' end,uid::text);
end $$;
create or replace function public.record_successful_login(p_uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set failed_login_attempts=0,updated_at=now() where id=p_uid and status='ACTIVE' and deleted_at is null;
  insert into public.audit_log(actor,actor_fno,action,target) select p_uid,fno,'LOGIN',fno from public.profiles where id=p_uid;
end $$;
revoke all on function public.record_failed_login(text,boolean), public.record_successful_login(uuid) from public, anon, authenticated;
grant execute on function public.record_failed_login(text,boolean), public.record_successful_login(uuid) to service_role;

comment on table public.profiles is 'Personnel identity and authorization. Passwords are stored only in Supabase Auth.';
comment on table public.leave_applications is 'Leave days are inclusive and derived from dates. R/H, Medical/LKD and Paternity/Spl use no E/L or C/L quota; they still count for presence seats.';
comment on table public.leave_policy is 'Single source of truth for 2027 leave quotas, rank strength and seat caps.';
