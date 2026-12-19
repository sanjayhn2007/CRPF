-- Public guest applications can only request rail tickets.
create or replace function public.enforce_rail_ticket_mode()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.govt_ticket and coalesce(new.ticket_mode, '') <> 'RAIL' then
    raise exception 'Government ticket transport is limited to Rail';
  end if;
  return new;
end;
$$;

drop trigger if exists leave_applications_rail_ticket_only on public.leave_applications;
create trigger leave_applications_rail_ticket_only
before insert or update of govt_ticket, ticket_mode on public.leave_applications
for each row execute function public.enforce_rail_ticket_mode();

revoke all on function public.enforce_rail_ticket_mode() from public, anon, authenticated;

