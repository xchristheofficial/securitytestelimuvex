-- 0011_sync_drop_membership_roles.sql
-- Remove membership_roles from synchronization.
--
-- 0010 added membership_roles to sync_coverage, but the sync engine keys every
-- entity on a single `id` UUID column: the change trigger reads `->> 'id'`, and
-- applyUpsert always inserts an `id`. membership_roles has a composite primary
-- key (school_id, membership_id, role_id) and no `id` column, so syncing it
-- would record every row under an empty entity id (revision collisions) and the
-- push path would try to insert a non-existent `id` column.
--
-- Membership and role-definition changes (the account-related entities a device
-- needs to know about) are still synchronized via `memberships` and `roles`.
-- A membership_roles row is a link whose meaning is carried by its two
-- referenced rows, which are themselves synced, so devices learn role
-- assignments through the membership and role records.

delete from public.sync_coverage where table_name = 'membership_roles';

drop trigger if exists sync_record on public.membership_roles;
