-- profiles_self_or_admin_read already permits users to read their own profile,
-- including pending profiles, so the narrower policy is redundant.
drop policy if exists profiles_pending_self_select on public.profiles;
