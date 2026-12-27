-- 0012_platform_owner.sql
-- Platform-owner (control-centre) schema.
--
-- ELIMUVEX is multi-tenant: each school is an isolated tenant with its own
-- administrators, roles and data. Above the schools sits a platform owner:
-- one account that runs the whole installation — registering and managing
-- schools, provisioning school administrators, overseeing devices and
-- synchronization across the platform, running backups, and holding the
-- platform-level audit trail.
--
-- This migration adds the platform-level tables. They are deliberately
-- NOT school-scoped: they describe the installation itself, not any one
-- school's records. Row-level security is enabled, but the policy is
-- platform-owner-only (a different model from the tenant_isolation policy
-- used on school tables). The running server connects as elimuvex_app and
-- is granted access; the platform-owner check happens in the application
-- layer (the platform routes require the platform.owner permission), while
-- RLS here is a second, independent guard so a direct database connection
-- cannot read platform tables without the right role.

create schema platform;
grant usage on schema platform to elimuvex_app, elimuvex_owner;

-- Who is a platform owner. A user row in identity.users plus a row here
-- makes that person a platform owner. One user may hold it. There is always
-- at least one; the last one cannot be removed.
create table platform.owners (
  user_id uuid primary key references identity.users,
  display_name text not null,
  granted_by uuid references identity.users,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

-- Platform-level settings (one row per key). Holds things like the backup
-- schedule, retention count, alert recipient, and feature flags that apply
-- to the whole installation rather than to one school.
create table platform.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references identity.users
);

-- One row per backup run. The backup tool writes a row when it starts and
-- updates it on completion, so the dashboard can show last success, next
-- scheduled, failures, sizes and destination without scanning the file
-- system.
create table platform.backup_runs (
  id bigint generated always as identity,
  status text not null check (status in ('running', 'success', 'failed', 'restored', 'restore_test')),
  trigger text not null default 'schedule',          -- schedule | manual | catchup | restore_test
  destination text not null default 'local',
  file_name text,
  size_bytes bigint,
  tables int,
  files int,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms int,
  error text,
  actor_id uuid references identity.users,
  primary key (id)
);
create index backup_runs_recent on platform.backup_runs (started_at desc);

-- Backup schedule state: when the next run is due, and when the last one
-- actually ran. The scheduler reads this to decide what to do, and to detect
-- a missed schedule after the server was off (catchup).
create table platform.backup_schedule (
  id int primary key default 1 check (id = 1),     -- singleton row
  enabled boolean not null default true,
  interval_minutes int not null default 1440,      -- daily by default
  keep_generations int not null default 14,
  next_run_at timestamptz not null default now(),
  last_run_at timestamptz,
  last_success_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into platform.backup_schedule default values;

-- Backup destinations. The local folder is always available; additional
-- destinations (a separate backup server, network storage) are listed here
-- so the dashboard can report where backups go and their health.
create table platform.backup_destinations (
  id text primary key,                              -- 'local' or a configured name
  kind text not null check (kind in ('local', 'remote')),
  path text not null,
  enabled boolean not null default true,
  last_used_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
insert into platform.backup_destinations (id, kind, path, enabled) values
  ('local', 'local', 'backups', true);

-- Restore-test results: a restore is not trusted until it is tested. Each
-- test run records whether the restored database was usable.
create table platform.restore_tests (
  id bigint generated always as identity,
  backup_file text not null,
  source_run_id bigint references platform.backup_runs,
  status text not null check (status in ('pending', 'running', 'passed', 'failed')),
  database_name text,
  schools int,
  students int,
  detail text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  triggered_by uuid references identity.users,
  primary key (id)
);

-- Platform-level audit trail. The school audit_log is school-scoped and
-- immutable; platform actions (registering a school, granting platform
-- ownership, running a backup, initiating a restore) need their own
-- append-only trail that is not tied to any single school.
create table platform.audit_log (
  id bigint generated always as identity,
  at timestamptz not null default now(),
  actor_id uuid references identity.users,
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb,
  request_id text,
  primary key (id)
);
create index platform_audit_recent on platform.audit_log (at desc);

-- The platform audit log is append-only, like the school one.
create function platform.audit_immutable() returns trigger language plpgsql as
$$ begin raise exception 'platform.audit_log is append-only' using errcode = '42501'; end $$;
create trigger platform_audit_no_change before update or delete on platform.audit_log for each row execute function platform.audit_immutable();
create trigger platform_audit_no_truncate before truncate on platform.audit_log for each statement execute function platform.audit_immutable();

-- ---- access control --------------------------------------------------------
-- RLS is on, but the policy allows only the platform-owner role. The app
-- role cannot read or write platform tables directly; the application layer
-- authenticates the caller as a platform owner and then writes through a
-- transaction. This keeps a leaked application credential from exposing the
-- control centre.
alter table platform.owners enable row level security;
alter table platform.owners force row level security;
alter table platform.settings enable row level security;
alter table platform.settings force row level security;
alter table platform.backup_runs enable row level security;
alter table platform.backup_runs force row level security;
alter table platform.backup_schedule enable row level security;
alter table platform.backup_schedule force row level security;
alter table platform.backup_destinations enable row level security;
alter table platform.backup_destinations force row level security;
alter table platform.restore_tests enable row level security;
alter table platform.restore_tests force row level security;
alter table platform.audit_log enable row level security;
alter table platform.audit_log force row level security;

-- The application role may read/write platform tables only when acting for
-- a platform owner. The guard is: the session's app.user_id must be a
-- non-revoked platform owner. The application sets app.user_id via
-- withContext(); a direct connection that never sets it gets nothing.
create policy platform_owner_all on platform.owners for all to elimuvex_app, elimuvex_owner
  using (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null))
  with check (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null));
create policy platform_owner_all on platform.settings for all to elimuvex_app, elimuvex_owner
  using (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null))
  with check (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null));
create policy platform_owner_all on platform.backup_runs for all to elimuvex_app, elimuvex_owner
  using (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null))
  with check (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null));
create policy platform_owner_all on platform.backup_schedule for all to elimuvex_app, elimuvex_owner
  using (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null))
  with check (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null));
create policy platform_owner_all on platform.backup_destinations for all to elimuvex_app, elimuvex_owner
  using (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null))
  with check (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null));
create policy platform_owner_all on platform.restore_tests for all to elimuvex_app, elimuvex_owner
  using (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null))
  with check (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null));
create policy platform_owner_all on platform.audit_log for select to elimuvex_app, elimuvex_owner
  using (exists (select 1 from platform.owners o where o.user_id = app.user_id() and o.revoked_at is null));

grant select, insert, update, delete on platform.owners to elimuvex_app;
grant select, insert, update on platform.settings to elimuvex_app;
grant select, insert, update on platform.backup_runs to elimuvex_app;
grant select, insert, update on platform.backup_schedule to elimuvex_app;
grant select, insert, update on platform.backup_destinations to elimuvex_app;
grant select, insert, update on platform.restore_tests to elimuvex_app;
grant select on platform.audit_log to elimuvex_app;

-- The application helper for writing a platform audit row.
create function platform.audit(action text, entity text, entity_id text, details jsonb default '{}'::jsonb)
returns void language plpgsql set search_path = platform, pg_temp as $$
begin
  insert into platform.audit_log (actor_id, action, entity, entity_id, details, request_id)
  values (app.user_id(), action, entity, entity_id, details, current_setting('app.request_id', true));
end $$;
revoke execute on function platform.audit(text, text, text, jsonb) from public;
grant execute on function platform.audit(text, text, text, jsonb) to elimuvex_app;
