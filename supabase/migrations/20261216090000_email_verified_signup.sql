-- Self-service signup creates a normal pending profile. Only an admin can activate it.
alter table public.profiles add column if not exists email text;
alter table public.profiles alter column force_change_password set default false;
update public.profiles set force_change_password=false where force_change_password=true;
create unique index if not exists profiles_email_lower_unique
  on public.profiles (lower(email)) where email is not null;

create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.status='ACTIVE' and p.deleted_at is null)
$$;
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='ADMIN' and p.status='ACTIVE' and p.deleted_at is null)
$$;
create or replace function public.bootstrap_admin_profile(p_uid uuid,p_fno text,p_rank text,p_name text,p_platoon text default '') returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('crpf-first-admin'));
  if exists(select 1 from public.profiles where role='ADMIN' and status='ACTIVE' and deleted_at is null) then raise exception 'An active admin already exists'; end if;
  insert into public.profiles(id,fno,rank,full_name,platoon,role,status,force_change_password)
  values(p_uid,upper(trim(p_fno)),p_rank,left(trim(p_name),120),left(coalesce(p_platoon,''),40),'ADMIN','ACTIVE',false);
end $$;

create or replace function public.handle_personnel_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  signup_fno text := upper(trim(coalesce(new.raw_user_meta_data->>'fno','')));
  signup_rank text := upper(trim(coalesce(new.raw_user_meta_data->>'rank','')));
  signup_name text := trim(coalesce(new.raw_user_meta_data->>'full_name',''));
  signup_platoon text := trim(coalesce(new.raw_user_meta_data->>'platoon',''));
begin
  if new.raw_user_meta_data->>'signup_flow' is distinct from 'self_service' then
    return new;
  end if;
  if new.email is null or signup_fno !~ '^[A-Z0-9/-]{1,24}$'
     or signup_rank not in ('INSP','SI','ASI','HC','CT')
     or length(signup_name) not between 2 and 120 or length(signup_platoon)>40 then
    raise exception 'Signup details are invalid';
  end if;
  insert into public.profiles(id,fno,email,rank,full_name,platoon,role,status,force_change_password)
  values(new.id,signup_fno,lower(new.email),signup_rank,signup_name,signup_platoon,'USER','PENDING',false);
  return new;
end;
$$;

drop trigger if exists on_auth_personnel_signup on auth.users;
create trigger on_auth_personnel_signup
after insert on auth.users
for each row execute function public.handle_personnel_signup();

drop policy if exists profiles_pending_self_select on public.profiles;
create policy profiles_pending_self_select on public.profiles
  for select to authenticated using (id=(select auth.uid()) and status='PENDING');
