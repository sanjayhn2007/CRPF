-- Self-registered personnel become active after Supabase verifies their email.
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
  values(new.id,signup_fno,lower(new.email),signup_rank,signup_name,signup_platoon,'USER','ACTIVE',false);
  return new;
end;
$$;

-- Existing confirmed self-registrations can sign in without a separate approval step.
update public.profiles p
set status='ACTIVE', updated_at=now()
from auth.users u
where p.id=u.id
  and p.role='USER'
  and p.status='PENDING'
  and p.email is not null
  and u.email_confirmed_at is not null
  and p.deleted_at is null;
