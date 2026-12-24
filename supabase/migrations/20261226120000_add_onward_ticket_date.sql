alter table public.leave_applications
  add column if not exists onward_ticket_date date;
