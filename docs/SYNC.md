# Offline-first synchronization

ELIMUVEX is offline-first. Every device — the web app, the Android app, any future
client — keeps working without a connection and merges its changes with the server
and with every other device when the connection returns. Records are never lost to a
dead signal, and a change made on one device reaches the others automatically.

This document describes how the synchronization layer works, what it covers, and how
to operate and troubleshoot it.

## How it works

The model is **revision-based, per-record synchronization**, not a full-database
copy. The server is the single source of truth; each device keeps a local mirror of
the records it uses, plus a revision number (`rev`) for each one.

1. **Register.** When a device first connects it registers itself
   (`POST /sync/devices`) with a stable `deviceId` and a `kind` (`web` or
   `android`). The device is listed in the admin panel and can be revoked.
2. **Change.** Every write to a covered table fires a database trigger that
   records the change in `sync_changes` and bumps the table's global revision
   counter in `sync_revisions`. The change carries the full new row (or, for a
   delete, the id).
3. **Push.** A device sends its local edits as a batch of ops
   (`POST /sync/push`). Each op carries a `baseRev` — the revision the device
   believed the record was at when it made the change. The server checks the
   current server revision against `baseRev`:
   - If nothing changed on the server since the device's `baseRev`, the op is
     applied and the new revision is returned.
   - If the server revision is newer (another device changed the record), the op is
     **held as a conflict** for a human to decide — it is never silently
     overwritten.
4. **Pull.** A device downloads every change newer than its checkpoint
   (`GET /sync/pull`), applies each one to its local mirror, and advances its
   checkpoint. It also receives any open conflicts for the school.
5. **Resolve.** An administrator resolves a held conflict
   (`POST /sync/conflicts/:id/resolve`) by keeping the server value, taking the
   device value, or discarding the device value.

The device repeats pull/push whenever the connection returns or the app returns to
the foreground. The web client also flushes its offline write-queue and then pulls,
so a reconnect fully reconciles.

## Coverage

Synchronization is opt-in per table via the `sync_coverage` table. Two modes:

- **`auto`** — the change is recorded automatically by the trigger and every
  device receives it. Used for the records a device works with day to day
  (students, classes, attendance, timetable, grades, messages, books, fees,
  transport, account membership and roles, and so on).
- **`hold`** — the change is recorded but requires an explicit decision before it
  is applied by another device. Used for sensitive or aggregated records
  (exams and marks, invoices and payments, expenses, safeguarding, behaviour,
  health, leave requests).

Tables are covered by a trigger (`app.sync_record_change()`) that fires before
insert/update/delete. Tables not in `sync_coverage` are not synchronized.

**Account-related changes** (criterion: authorised account changes sync when
connectivity returns) are covered: `memberships` (who belongs to a school and
whether they are active) and `roles` (role definitions and permissions). These
are school-scoped tenant rows with no credentials, so they replicate safely and
keep a device's local picture of who has access — and what they can do —
current. `membership_roles` (the link between a member and a role) is
intentionally **not** synced: it has a composite key and no `id` column, which
the revision engine requires; a device learns a member's roles through the
synced `memberships` and `roles` records.

**Never synced**: `identity.users`, `identity.sessions`, and
`identity.password_resets` live in the separate auth database. Password hashes,
session tokens, and recovery codes are never transferred to a device. If a
password cannot be migrated, the supported path is the password-reset flow
(`/auth/forgot` → `/auth/reset/:token`), which sets a new hash on the server
only. `invitations` is also excluded: it holds a one-time `token_hash` credential
and is short-lived by design.

Excluded entirely: `files` (binary attachments are fetched on demand) and
`vision`/`biometric` (face templates and biometric data are never replicated).

| Area | Tables (selected) | Mode |
| --- | --- | --- |
| Structure | `academic_years`, `terms`, `grade_levels`, `grade_bands`, `subjects`, `periods` | auto |
| People | `students`, `staff`, `guardians`, `student_guardians`, `classes`, `enrolments` | auto |
| Timetable & attendance | `timetable_slots`, `attendance_registers`, `attendance_marks`, `staff_attendance` | auto |
| Learning | `courses`, `lessons`, `course_posts`, `quizzes`, `attempts`, `attempt_answers`, `lesson_progress`, `assignments`, `submissions` | auto |
| Communication | `announcements`, `events`, `event_rsvps`, `messages`, `conversations`, `conversation_members`, `notifications` | auto |
| Library & transport | `books`, `book_copies`, `loans`, `routes`, `route_stops`, `route_riders`, `trips`, `vehicles` | auto |
| Operations | `report_comments`, `visitors`, `leave_types` | auto |
| Accounts | `memberships`, `roles` | auto |
| Exams | `exams`, `exam_papers`, `exam_marks` | hold |
| Finance | `fee_items`, `invoices`, `invoice_lines`, `payments`, `expenses` | hold |
| Safeguarding & wellbeing | `safeguarding_concerns`, `concern_actions`, `behaviour_records`, `student_health`, `leave_requests` | hold |

## Multi-school

Every sync table is school-scoped: rows carry `school_id`, row-level security
(`tenant_isolation`) enforces it, and all queries filter by `app.school_id()`.
A device registered in one school only ever pushes and pulls that school's
records. There is no cross-school synchronization; a user signed in to multiple
schools uses a separate sync context per school.

## Ownership

To prevent a user from overwriting another user's records, push applies an
ownership check (`OWNERSHIP` in the server module). A non-staff push of a record
must match the owner of that record:

| Table | Owner column |
| --- | --- |
| `submissions` | `student_id` |
| `messages` | `sender_id` |
| `attempts` | `student_id` |

Staff can push any record in their school. A push that violates ownership is
rejected with a `forbidden` reason.

## Conflicts

A conflict is raised when a device pushes a change whose `baseRev` is behind the
server revision — meaning another device already changed the same record. The
device's proposed value and the server's current value are both preserved in
`sync_conflicts`.

Resolution is always a human decision, made in **School settings >
Synchronisation > Conflicts**:

- **Keep server** — discard the device's value; the server row stands.
- **Take device value** — apply the device's proposed payload over the server
  row.
- **Discard device value** — drop the device's proposed change entirely.

Some conflicts are **auto-resolved**: when the two changes are identical, the
merge is unambiguous and the conflict is resolved without a human.

## Devices

Each device has a stable `deviceId`, a `kind` (`web` / `android`), the app
version, the last time it was seen, and its sync checkpoint. Devices are listed
in the admin panel. A device can be **revoked**; once revoked it can no longer
push or pull, so a lost device stops syncing immediately. Revocation is recorded
in the audit log.

## The web client

The web app's sync engine lives in `apps/web/src/lib/sync.ts` and uses its own
IndexedDB database (`elimuvex-sync`) with four stores:

- **`meta`** — the checkpoint, last sync time, and last error.
- **`revs`** — the per-record revision number for conflict detection.
- **`entities`** — the local mirror of synced records.
- **`conflicts`** — conflicts surfaced to the user.

Public API:

| Function | Purpose |
| --- | --- |
| `deviceId()` | The stable per-browser device id. |
| `useSyncStatus()` / `getSyncStatus()` | Subscribe to / read the sync status. |
| `registerDevice(kind)` | Register the device with the server. |
| `pull()` | Download and apply changes newer than the checkpoint. |
| `pushOps(ops)` | Push a batch of local ops. |
| `resolveConflict(id, resolution, note?)` | Resolve a held conflict. |
| `listOpenConflicts()` | Open conflicts for this school. |
| `getEntity(table, id)` / `getRev(table, id)` | Read the local mirror / revision. |
| `syncNow()` | Run a push-then-pull cycle now. |
| `startSync(kind)` | Start automatic sync on connect and on foreground. |
| `clearSyncStores()` | Reset the local mirror (used for device reset / tests). |

The engine is wired into `apps/web/src/lib/api.ts`: `setApiUser` starts sync, and
`flush()` (which sends the offline write-queue) calls `pull()` afterwards, so a
reconnect fully reconciles local changes with the server. It is a separate
IndexedDB database from the offline cache in `offline.ts` and does not interfere
with it.

## The server

The synchronization endpoints live in `apps/api/src/modules/sync.ts` and are
auto-registered. They sit under each school's namespace:

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| `POST` | `/sync/devices` | `member` | Register or heartbeat a device |
| `GET` | `/sync/status` | `sync.manage` | Devices, conflict counts, totals |
| `POST` | `/sync/push` | `member` | Push a batch of ops |
| `GET` | `/sync/pull?since&deviceId` | `member` | Pull changes newer than a checkpoint |
| `GET` | `/sync/conflicts` | `sync.manage` | List conflicts |
| `GET` | `/sync/conflicts/:id` | `sync.manage` | One conflict, both values |
| `POST` | `/sync/conflicts/:id/resolve` | `sync.manage` | Resolve a conflict |
| `POST` | `/sync/devices/:device_id/revoke` | `sync.manage` | Revoke a device |

The `sync.manage` permission is granted to the `principal` and `administrator`
role templates.

## Data model

Defined in `apps/api/migrations/0008_sync.sql` (schema, triggers, policies) and
`0009_sync_sequences.sql` (sequence grant):

| Table | Purpose |
| --- | --- |
| `sync_coverage` | Which tables synchronize, and in which mode. |
| `sync_devices` | Registered devices and their revocation state. |
| `sync_checkpoints` | Per-device pull checkpoint and last sync time. |
| `sync_revisions` | Per-table global revision counter. |
| `sync_changes` | The ordered log of every change, with payload. |
| `sync_applied` | Record of which changes a device has applied (idempotency). |
| `sync_conflicts` | Held conflicts and their resolution. |

The trigger `app.sync_record_change()` fires before insert/update/delete on every
covered table, writes the change to `sync_changes`, and bumps the table revision.
It is transparent to the trigger's own operation (it returns the original row).

## Operating and troubleshooting

- **A device won't sync.** Check the admin panel: if it is **Revoked**, restore it
  by re-registering. If **Last seen** is stale, the device has not reconnected.
- **Changes stuck in a conflict.** Open School settings > Synchronisation >
  Conflicts and resolve each one. Until then the device keeps its local value and
  does not overwrite the server.
- **A new table should synchronize.** Insert a row into `sync_coverage`
  (`auto` or `hold`); the trigger is created automatically. Re-run migrations if
  the table is not yet trigger-covered.
- **Re-running migrations is guarded.** `0008_sync.sql` and `0009_sync_sequences.sql`
  carry a checksum; applied migrations are never edited. To change the schema, add
  a new migration.
