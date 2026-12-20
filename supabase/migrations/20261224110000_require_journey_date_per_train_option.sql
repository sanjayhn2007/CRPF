create or replace function public.valid_guest_rail_train_options(p_options jsonb)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
begin
  if jsonb_typeof(p_options) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_options) < 1 or jsonb_array_length(p_options) > 8 then return false; end if;
  return not exists (
    select 1 from jsonb_array_elements(p_options) as option_item
    where coalesce(trim(option_item ->> 'from'), '') = '' or length(option_item ->> 'from') > 100
      or coalesce(trim(option_item ->> 'to'), '') = '' or length(option_item ->> 'to') > 100
      or coalesce(trim(option_item ->> 'train_number'), '') = '' or length(option_item ->> 'train_number') > 20
      or coalesce(trim(option_item ->> 'train_name'), '') = '' or length(option_item ->> 'train_name') > 100
      or coalesce(option_item ->> 'coach', '') not in ('1AC', '2AC', '3AC')
      or length(coalesce(option_item ->> 'serial', '')) > 50
      or coalesce(option_item ->> 'journey_date', '') !~ '^\d{4}-\d{2}-\d{2}$'
      or to_char(to_date(option_item ->> 'journey_date', 'YYYY-MM-DD'), 'YYYY-MM-DD') <> option_item ->> 'journey_date'
  );
end;
$$;
