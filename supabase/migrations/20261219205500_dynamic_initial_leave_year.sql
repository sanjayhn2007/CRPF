-- Fresh installations start with the current calendar year. Existing operational
-- policy rows are preserved and remain changeable by an authorized operator.
alter table public.leave_policy
  alter column leave_year set default (extract(year from current_date)::integer),
  alter column early_cutoff set default make_date(extract(year from current_date)::integer, 6, 15);

do $$
declare
  current_leave_year integer := extract(year from current_date)::integer;
begin
  -- The original bootstrap migration predates configurable leave years. Move
  -- only an empty, untouched installation off its legacy seed year.
  if not exists (select 1 from public.profiles)
     and not exists (select 1 from public.leave_applications) then
    update public.leave_policy
    set leave_year = current_leave_year,
        early_cutoff = make_date(current_leave_year, extract(month from early_cutoff)::integer, extract(day from early_cutoff)::integer),
        updated_at = now()
    where id = true and leave_year = 2027;
  end if;
end;
$$;
