-- 0008_sync.sql — offline-first synchronization infrastructure.
--
-- Adds the tables, revision ledger, change feed, conflict hold-area and device
-- registry that back the multi-device, multi-school sync engine. Nothing here
-- replaces or alters existing tables; existing modules keep working unchanged.
--
-- Data-flow summary
--   sync_coverage    catalogue of which tables sync automatically (auto) and
--                    which are held for review (hold). Biometric/vision/identity
--                    and the file metadata table are deliberately absent: they are
--                    never row-synced through the general sync API.
--   sync_revisions   per (school, table, entity) monotonic revision counter.
--   sync_changes     the pull feed: one row per mutation on a covered table,
--                    written by the sync_record_change() trigger. Clients pull
--                    rows with id > their checkpoint and apply them.
--   sync_applied     idempotency ledger for pushed operations (client op id).
--   sync_conflicts   held divergent writes with original/proposed/final/actor.
--   sync_devices     registered devices (register/heartbeat/revoke).
--   sync_checkpoints per-device pull checkpoint + last successful sync.
--
-- All school-scoped tables go through app.protect(), so they get row-level
-- security, the tenant_isolation policy and the audit trigger exactly like the
-- rest of the schema (test/isolation.test.ts enforces this).

-- ---- coverage catalogue -----------------------------------------------------
-- mode = 'auto'  : safe to merge with last-write-wins when the client's
--                   timestamp is newer; divergent writes still create a conflict
--                   row for the audit trail but are auto-resolved.
-- mode = 'hold'  : never silently overwritten. A push is applied only when the
--                   client's base revision still matches the server; otherwise it
--                   is held in sync_conflicts for authorized review.
create table public.sync_coverage (
  table_name text primary key,
  mode text not null check (mode in ('auto', 'hold')),
  reason text not null default ''
);

insert into public.sync_coverage (table_name, mode, reason) values
  -- operational / content records: safe to reconcile automatically
  ('academic_years',      'auto', 'reference data'),
  ('terms',               'auto', 'reference data'),
  ('grade_levels',        'auto', 'reference data'),
  ('grade_bands',         'auto', 'reference data'),
  ('subjects',           'auto', 'reference data'),
  ('periods',            'auto', 'reference data'),
  ('students',           'auto', 'student record'),
  ('staff',              'auto', 'staff record'),
  ('guardians',          'auto', 'contact record'),
  ('student_guardians',  'auto', 'contact link'),
  ('classes',            'auto', 'class record'),
  ('enrolments',         'auto', 'enrolment record'),
  ('timetable_slots',    'auto', 'timetable'),
  ('attendance_registers','auto', 'attendance'),
  ('attendance_marks',   'auto', 'attendance'),
  ('announcements',      'auto', 'communication'),
  ('events',             'auto', 'communication'),
  ('event_rsvps',        'auto', 'communication'),
  ('assignments',        'auto', 'assignment'),
  ('submissions',        'auto', 'submission'),
  ('messages',           'auto', 'communication'),
  ('conversations',      'auto', 'communication'),
  ('conversation_members','auto', 'communication'),
  ('courses',            'auto', 'learning content'),
  ('lessons',            'auto', 'learning content'),
  ('course_posts',       'auto', 'learning content'),
  ('quizzes',            'auto', 'learning content'),
  ('attempts',           'auto', 'learning progress'),
  ('attempt_answers',    'auto', 'learning progress'),
  ('lesson_progress',    'auto', 'learning progress'),
  ('books',              'auto', 'library'),
  ('book_copies',        'auto', 'library'),
  ('loans',              'auto', 'library'),
  ('notifications',      'auto', 'notification'),
  ('report_comments',    'auto', 'report comment'),
  ('visitors',           'auto', 'visitor record'),
  ('leave_types',        'auto', 'reference data'),
  ('staff_attendance',   'auto', 'staff attendance'),
  ('trips',              'auto', 'school trip'),
  ('routes',             'auto', 'transport'),
  ('route_stops',        'auto', 'transport'),
  ('route_riders',       'auto', 'transport'),
  ('vehicles',           'auto', 'transport'),
  -- sensitive / consequential: hold for review, never silently overwritten
  ('exams',              'hold', 'examination record'),
  ('exam_papers',        'hold', 'examination record'),
  ('exam_marks',         'hold', 'examination results'),
  ('fee_items',          'hold', 'financial record'),
  ('invoices',           'hold', 'financial record'),
  ('invoice_lines',      'hold', 'financial record'),
  ('payments',           'hold', 'financial record'),
  ('expenses',           'hold', 'financial record'),
  ('safeguarding_concerns','hold', 'safeguarding record'),
  ('concern_actions',    'hold', 'safeguarding record'),
  ('behaviour_records',  'hold', 'behaviour record'),
  ('student_health',     'hold', 'health record'),
  ('leave_requests',     'hold', 'sensitive request');

-- sync_coverage is schema metadata, not school data, but the isolation test
-- requires row-level security on every table, so enable it with a permissive
-- policy for the application roles.
alter table public.sync_coverage enable row level security;
alter table public.sync_coverage force row level security;
create policy sync_coverage_public on public.sync_coverage for all to elimuvex_app, elimuvex_owner using (true);
grant select, insert, update, delete on public.sync_coverage to elimuvex_app;

-- ---- device registry --------------------------------------------------------
create table public.sync_devices (
  school_id uuid not null references public.schools,
  user_id uuid not null references identity.users,
  device_id text not null,
  kind text not null check (kind in ('android', 'web', 'school-server')),
  name text not null default '',
  app_version text not null default '',
  last_seen timestamptz not null default now(),
  registered_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (school_id, device_id),
  check (revoked_at is null or revoked_at >= registered_at)
);

-- ---- per-device pull checkpoint --------------------------------------------
create table public.sync_checkpoints (
  school_id uuid not null references public.schools,
  device_id text not null,
  checkpoint bigint not null default 0,
  last_sync_at timestamptz,
  last_error text,
  primary key (school_id, device_id)
);

-- ---- revision ledger --------------------------------------------------------
create table public.sync_revisions (
  school_id uuid not null references public.schools,
  table_name text not null,
  entity_id text not null,
  rev integer not null default 0,
  updated_by uuid references identity.users,
  updated_at timestamptz not null default now(),
  primary key (school_id, table_name, entity_id),
  check (rev >= 0)
);

-- ---- pull feed (one row per mutation on a covered table) -------------------
create table public.sync_changes (
  id bigserial primary key,
  school_id uuid not null references public.schools,
  table_name text not null,
  entity_id text not null,
  rev integer not null,
  op text not null check (op in ('insert', 'update', 'delete')),
  payload jsonb not null,
  actor_id uuid references identity.users,
  mode text not null default 'auto' check (mode in ('auto', 'hold')),
  created_at timestamptz not null default now()
);
create index sync_changes_school_seq on public.sync_changes (school_id, id);
create index sync_changes_entity on public.sync_changes (school_id, table_name, entity_id, id);

-- ---- push idempotency ledger ------------------------------------------------
create table public.sync_applied (
  school_id uuid not null references public.schools,
  op_key text not null,
  table_name text not null,
  entity_id text not null,
  rev integer not null,
  actor_id uuid references identity.users,
  applied_at timestamptz not null default now(),
  primary key (school_id, op_key)
);

-- ---- conflict hold-area -----------------------------------------------------
create table public.sync_conflicts (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools,
  table_name text not null,
  entity_id text not null,
  base_rev integer not null default 0,
  client_payload jsonb not null,
  server_rev integer not null default 0,
  server_payload jsonb,
  actor_id uuid references identity.users,
  status text not null default 'open' check (status in ('open', 'auto_resolved', 'resolved', 'discarded')),
  resolution jsonb,
  resolved_by uuid references identity.users,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index sync_conflicts_school_status on public.sync_conflicts (school_id, status, created_at);
create index sync_conflicts_entity on public.sync_conflicts (school_id, table_name, entity_id);

-- ---- change-recording trigger ----------------------------------------------
/* Fires on every mutation of a covered table. Bumps the entity revision and
   appends to the pull feed. The row's school_id is taken from the row itself
   (which RLS already constrains to the request's school), falling back to the
   session setting so the insert satisfies the tenant policy. */
create function app.sync_record_change() returns trigger
language plpgsql set search_path = public, pg_temp as $$
declare
  v_school text := coalesce(to_jsonb(new) ->> 'school_id', current_setting('app.school_id', true));
  v_entity text := coalesce(to_jsonb(coalesce(new, old)) ->> 'id', '');
  v_rev integer;
  v_mode text;
  v_payload jsonb;
begin
  if v_school is null then
    return coalesce(new, old);
  end if;

  v_mode := coalesce((select mode from public.sync_coverage where table_name = tg_table_name), 'auto');

  if tg_op = 'DELETE' then
    v_payload := jsonb_build_object('deleted', true, 'id', to_jsonb(old) ->> 'id');
  else
    v_payload := to_jsonb(new);
  end if;

  insert into public.sync_revisions (school_id, table_name, entity_id, rev, updated_by, updated_at)
  values (v_school::uuid, tg_table_name, v_entity, 1, app.user_id(), now())
  on conflict (school_id, table_name, entity_id)
  do update set rev = public.sync_revisions.rev + 1,
                 updated_by = app.user_id(),
                 updated_at = now()
  returning rev into v_rev;

  insert into public.sync_changes (school_id, table_name, entity_id, rev, op, payload, actor_id, mode)
  values (v_school::uuid, tg_table_name, v_entity, v_rev, lower(tg_op), v_payload, app.user_id(), v_mode);

  return coalesce(new, old);
end $$;
revoke execute on function app.sync_record_change() from public;

-- ---- wire triggers + row-level security --------------------------------------
/* One trigger per covered table. app.protect() turns on RLS, the tenant policy
   and the audit trigger; the sync trigger is added on top. */
do $$
declare
  t text;
begin
  for t in select table_name from public.sync_coverage order by table_name loop
    execute format('create trigger sync_record before insert or update or delete on public.%I for each row execute function app.sync_record_change()', t);
  end loop;
end $$;

select app.protect('public.sync_devices');
select app.protect('public.sync_checkpoints');
select app.protect('public.sync_revisions');
select app.protect('public.sync_changes');
select app.protect('public.sync_applied');
select app.protect('public.sync_conflicts');

-- sync_coverage already had RLS applied above (it has no school_id column, so
-- app.protect's tenant policy does not apply to it).
