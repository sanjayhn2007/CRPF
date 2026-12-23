-- OC approval decisions are made from the submitted applications. Leave seat
-- and rank counts may inform that decision, but must not block an admin choice.
create or replace function public.admin_set_leave_status(
  p_id uuid,
  p_status text,
  p_remarks text default '',
  p_emergency_override boolean default false
) returns public.leave_applications
language plpgsql security definer set search_path = '' as $$
declare
  a public.leave_applications%rowtype;
begin
  if not public.is_admin() then raise exception 'Admin access required'; end if;
  if p_status not in ('SANCTIONED', 'REJECTED') then raise exception 'Invalid decision'; end if;
  select * into a from public.leave_applications where id = p_id for update;
  if not found then raise exception 'Application not found'; end if;
  if a.status <> 'PENDING' then raise exception 'Application is no longer pending'; end if;

  update public.leave_applications
  set status = p_status, remarks = left(coalesce(p_remarks, ''), 1000),
      action_by = auth.uid(), action_at = now(), updated_at = now()
  where id = p_id returning * into a;

  insert into public.audit_log(actor, actor_fno, action, target, before_data, after_data, metadata)
  select auth.uid(), fno, 'LEAVE_' || p_status, a.fno,
    jsonb_build_object('application_id', p_id, 'status', 'PENDING'),
    jsonb_build_object('status', p_status, 'remarks', left(coalesce(p_remarks, ''), 1000)),
    jsonb_build_object('application_group_id', a.application_group_id,
                       'approval_mode', 'admin_selected')
  from public.profiles where id = auth.uid();

  return a;
end;
$$;
