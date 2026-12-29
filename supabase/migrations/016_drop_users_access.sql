-- ============================================================================
-- MIGRATION 016: DROP USERS & ACCESS MODULE RPC
-- Removes the Users & Access (/users, Module M1) set_user_access RPC.
-- Preserves public.profiles, StaffPage RPCs (update_staff_member), and auth triggers.
-- Also delete Edge Function `invite-user` in Supabase Dashboard / CLI if deployed.
-- ============================================================================

REVOKE ALL ON FUNCTION public.set_user_access(uuid, text, boolean, uuid) FROM PUBLIC, authenticated, anon;
DROP FUNCTION IF EXISTS public.set_user_access(uuid, text, boolean, uuid);
