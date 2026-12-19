-- Personnel apply without Auth; retired self-service database endpoints must stay inaccessible.
revoke all on function public.is_active_user() from public, anon, authenticated;
