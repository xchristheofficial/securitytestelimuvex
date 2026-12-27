-- 0010_sync_account_tables.sql
-- Bring account-related tenant changes into synchronization.
--
-- Acceptance criterion: account-related changes (role assignments, membership
-- status, role definitions) must propagate to devices when connectivity
-- returns, so a device's local copy of who has access and what they can do
-- stays current.
--
-- Covered here:
--   memberships        who belongs to a school and whether they are active
--   membership_roles   which roles a member holds
--   roles              the role definitions and their permissions
--
-- All three are school-scoped tenant data with school_id + id, already protected
-- by RLS (tenant_isolation) and the audit trigger. They carry no credentials:
-- memberships.user_id is an identity reference (a UUID), roles.permissions is
-- an array of permission strings. Syncing them is safe.
--
-- deliberately NOT covered: invitations. An invitation row holds token_hash, a
-- one-time credential, and invitations are short-lived by design. Replicating
-- token_hash to every device would leak sign-in capability. Invitations stay
-- server-side only.
--
-- identity.users / identity.sessions / identity.password_resets live in the
-- separate auth database and are never synced; password hashes and session
-- tokens are never transferred to a device.

insert into public.sync_coverage (table_name, mode, reason) values
  ('memberships',      'auto', 'account membership and status'),
  ('membership_roles', 'auto', 'role assignment for a member'),
  ('roles',            'auto', 'role definition and permissions')
on conflict (table_name) do update
  set mode = excluded.mode, reason = excluded.reason;

-- Wire the sync trigger on each newly covered table. The trigger function
-- app.sync_record_change() was created by 0008_sync.sql and is unchanged.
do $$
declare
  t text;
begin
  for t in select table_name from public.sync_coverage
    where table_name in ('memberships', 'membership_roles', 'roles')
    order by table_name loop
    execute format('create trigger sync_record before insert or update or delete on public.%I for each row execute function app.sync_record_change()', t);
  end loop;
end $$;
