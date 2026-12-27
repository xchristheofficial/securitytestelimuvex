-- 0015_platform_owner_policies.sql
-- Recreate the platform-owner RLS policies.
--
-- Migration 0014 used `drop function platform.is_owner() cascade` to replace
-- the helper, and CASCADE also dropped every policy that referenced it. The
-- policies were removed but not recreated, leaving the platform tables with
-- RLS enabled and no policy at all — which means the app role could see
-- nothing (and the owner role, being the table owner, could see everything).
-- This migration recreates the policies so the platform-owner guard is
-- restored: only a non-revoked platform owner (checked by is_owner()) can
-- read or write the platform tables.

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
