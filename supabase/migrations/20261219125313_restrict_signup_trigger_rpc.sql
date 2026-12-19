-- This function is called only by the auth.users trigger, never by client RPC.
revoke all on function public.handle_personnel_signup() from public, anon, authenticated;
