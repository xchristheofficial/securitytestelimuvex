-- 0014_platform_owner_noforce.sql
-- Make the platform.owners table NO FORCE ROW LEVEL SECURITY and simplify
-- the is_owner() helper.
--
-- The recursion in 0013/0014-policies comes from platform.owners being FORCE
-- RLS: the is_owner() SECURITY DEFINER function (which runs as the owner
-- role) is itself subject to the policy on owners, which calls is_owner()
-- again, forever. SET LOCAL row_security = off does not break the cycle when
-- the function is invoked from a policy expression.
--
-- The fix: owners is the registry of who is a platform owner. It is small
-- (one row per owner) and holds no secrets. Making it NO FORCE lets the
-- SECURITY DEFINER is_owner() function read it without recursion, while the
-- application role (elimuvex_app) remains fully subject to the RLS policy.
-- Only the operator role (elimuvex_owner, which already has full database
-- access) can bypass it. This is the same trust boundary as the rest of the
-- installation: the app role never bypasses RLS.

alter table platform.owners no force row level security;

-- Recreate the helper without the SET LOCAL, which is now unnecessary and was
-- the source of the recursion.
drop function if exists platform.is_owner() cascade;
create function platform.is_owner() returns boolean
language plpgsql SECURITY DEFINER set search_path = platform, pg_temp as $$
begin
  return exists (select 1 from platform.owners o
    where o.user_id = app.user_id() and o.revoked_at is null);
end $$;
revoke execute on function platform.is_owner() from public;
grant execute on function platform.is_owner() to elimuvex_app, elimuvex_owner;
