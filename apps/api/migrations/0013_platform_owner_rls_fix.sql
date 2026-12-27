-- 0013_platform_owner_rls_fix.sql
-- Fix infinite recursion in the platform-owner RLS policies.
--
-- 0012 defined each platform policy as an inline `exists (select 1 from
-- platform.owners ...)`. For the `owners` table itself, that subquery is
-- evaluated under the same policy, which re-checks `owners`, which re-runs
-- the subquery — infinite recursion. Every platform table was unreadable.
--
-- The fix is the standard pattern: a SECURITY DEFINER helper that checks
-- whether the session user is a non-revoked platform owner, with row
-- security disabled inside the function so it does not recurse. All
-- policies delegate to it.

create function platform.is_owner() returns boolean
language plpgsql SECURITY DEFINER set search_path = platform, pg_temp as $$
begin
  set local row_security = off;
  return exists (select 1 from platform.owners o
    where o.user_id = app.user_id() and o.revoked_at is null);
end $$;
revoke execute on function platform.is_owner() from public;
grant execute on function platform.is_owner() to elimuvex_app, elimuvex_owner;

-- Rewrite every platform policy to delegate to platform.is_owner().
drop policy if exists platform_owner_all on platform.owners;
drop policy if exists platform_owner_all on platform.settings;
drop policy if exists platform_owner_all on platform.backup_runs;
drop policy if exists platform_owner_all on platform.backup_schedule;
drop policy if exists platform_owner_all on platform.backup_destinations;
drop policy if exists platform_owner_all on platform.restore_tests;
drop policy if exists platform_owner_all on platform.audit_log;

create policy platform_owner_all on platform.owners for all to elimuvex_app, elimuvex_owner
  using (platform.is_owner()) with check (platform.is_owner());
create policy platform_owner_all on platform.settings for all to elimuvex_app, elimuvex_owner
  using (platform.is_owner()) with check (platform.is_owner());
create policy platform_owner_all on platform.backup_runs for all to elimuvex_app, elimuvex_owner
  using (platform.is_owner()) with check (platform.is_owner());
create policy platform_owner_all on platform.backup_schedule for all to elimuvex_app, elimuvex_owner
  using (platform.is_owner()) with check (platform.is_owner());
create policy platform_owner_all on platform.backup_destinations for all to elimuvex_app, elimuvex_owner
  using (platform.is_owner()) with check (platform.is_owner());
create policy platform_owner_all on platform.restore_tests for all to elimuvex_app, elimuvex_owner
  using (platform.is_owner()) with check (platform.is_owner());
create policy platform_owner_all on platform.audit_log for select to elimuvex_app, elimuvex_owner
  using (platform.is_owner());
