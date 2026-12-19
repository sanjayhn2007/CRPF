-- Disable app-based administrator bootstrapping. Admin role assignments are
-- intentionally managed by an authorized operator in the Supabase Dashboard.
drop function if exists public.consume_bootstrap_token(text);
drop function if exists public.bootstrap_admin_profile(uuid, text, text, text, text);
drop table if exists private.bootstrap_guard;
