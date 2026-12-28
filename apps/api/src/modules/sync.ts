import { z } from 'zod';
import type { Permission } from '@elimuvex/shared';
import type { Tx } from '../db.ts';
import { HttpError, forbidden, invalid } from '../errors.ts';
import type { Router, TenantCtx } from '../http.ts';

/**
 * Central-server synchronization engine.
 *
 * Devices push local changes here and pull server changes back. The engine is
 * deliberately conservative: it never trusts a device-supplied school, account
 * or permission (the tenant router settles those from the session), it applies
 * a per-table permission map to every pushed operation, and it routes writes to
 * sensitive tables through a conflict hold-area instead of silently overwriting.
 *
 * Revision model: every mutation of a covered table fires the
 * `app.sync_record_change()` trigger, which bumps `sync_revisions.rev` and
 * appends to the `sync_changes` pull feed. A push carries the revision the
 * device last saw (`baseRev`); if the server has moved past it, the write is
 * either auto-resolved (last-write-wins, for `auto` tables, when the client's
 * timestamp is newer) or held for review (for `hold` tables).
 */

// ---- input schemas ---------------------------------------------------------
const deviceKind = z.enum(['android', 'web', 'school-server']);
const deviceInput = z.object({
  deviceId: z.string().min(1).max(100),
  kind: deviceKind,
  name: z.string().max(200).default(''),
  appVersion: z.string().max(50).default(''),
});
const opKind = z.enum(['upsert', 'delete']);
const pushOp = z.object({
  opId: z.string().min(1).max(100),
  table: z.string().min(1).max(60),
  entityId: z.string().min(1).max(60),
  baseRev: z.number().int().min(0).default(0),
  op: opKind,
  payload: z.record(z.string(), z.unknown()).optional(),
  updatedAt: z.string().datetime().optional(),
});
const pushInput = z.object({ deviceId: z.string().min(1).max(100), ops: z.array(pushOp).min(1).max(200) });
const pullInput = z.object({ since: z.coerce.number().int().min(0).default(0), deviceId: z.string().min(1).max(100) });
const resolveInput = z.object({
  resolution: z.enum(['accept_server', 'accept_client', 'discard']),
  note: z.string().max(2000).optional(),
});

// ---- per-table authorization ----------------------------------------------
/* A pushed operation must carry at least one of these permissions. 'member'
   means any active school member qualifies (used for rows a person owns, such
   as their own submissions or messages). */
const TABLE_PERMISSIONS: Record<string, (Permission | 'member')[]> = {
  students: ['students.write'], staff: ['staff.write'], guardians: ['students.write'], student_guardians: ['students.write'],
  classes: ['academics.manage'], enrolments: ['academics.manage'], subjects: ['academics.manage'],
  academic_years: ['academics.manage'], terms: ['academics.manage'], grade_levels: ['academics.manage'],
  grade_bands: ['academics.manage'], periods: ['academics.manage'], timetable_slots: ['academics.manage'],
  attendance_registers: ['attendance.take', 'attendance.manage'], attendance_marks: ['attendance.take', 'attendance.manage'],
  announcements: ['comms.announce'], events: ['events.manage'], event_rsvps: ['events.manage', 'member'],
  assignments: ['learning.teach', 'learning.manage_all'],
  submissions: ['learning.teach', 'learning.manage_all', 'member'],
  messages: ['comms.message', 'member'], conversations: ['comms.message', 'member'], conversation_members: ['comms.message', 'member'],
  courses: ['learning.teach', 'learning.manage_all'], lessons: ['learning.teach', 'learning.manage_all'],
  course_posts: ['learning.teach', 'learning.manage_all'], quizzes: ['learning.teach', 'learning.manage_all'],
  attempts: ['learning.teach', 'learning.manage_all', 'member'], attempt_answers: ['learning.teach', 'learning.manage_all', 'member'],
  lesson_progress: ['learning.teach', 'learning.manage_all', 'member'],
  books: ['library.manage'], book_copies: ['library.manage'], loans: ['library.manage'],
  notifications: ['member'], report_comments: ['exams.manage', 'learning.teach'],
  visitors: ['visitors.manage'], leave_types: ['staff.write', 'leave.approve'], staff_attendance: ['staff.write'],
  trips: ['transport.manage'], routes: ['transport.manage'], route_stops: ['transport.manage'], route_riders: ['transport.manage'], vehicles: ['transport.manage'],
  // hold tables: still require the relevant role before a write is even considered
  exams: ['exams.manage'], exam_papers: ['exams.manage'], exam_marks: ['exams.manage', 'learning.teach'],
  fee_items: ['finance.write'], invoices: ['finance.write'], invoice_lines: ['finance.write'], payments: ['finance.write'], expenses: ['finance.write'],
  safeguarding_concerns: ['safeguarding.report', 'safeguarding.manage'], concern_actions: ['safeguarding.manage'],
  behaviour_records: ['behaviour.record'], student_health: ['health.read'], leave_requests: ['staff.write', 'leave.approve'],
  // account-related tenant tables (added in 0010_sync_account_tables.sql)
  memberships: ['users.manage'], roles: ['roles.manage'],
};

/** Tables where a non-staff member may only push rows they own. */
const OWNERSHIP: Record<string, { col: string; resolve: 'user' | 'student' }> = {
  submissions: { col: 'student_id', resolve: 'student' },
  messages: { col: 'sender_id', resolve: 'user' },
  attempts: { col: 'student_id', resolve: 'student' },
};

/** Columns the server owns; never taken from a pushed payload. */
const SERVER_OWNED = new Set(['school_id', 'id', 'created_at', 'updated_at']);

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function coverage(tx: Tx, table: string): Promise<{ mode: 'auto' | 'hold' } | null> {
  return tx.maybe<{ mode: 'auto' | 'hold' }>('select mode from sync_coverage where table_name = $1', [table]);
}

async function serverRev(tx: Tx, table: string, entityId: string) {
  return tx.maybe<{ rev: number; updated_at: Date; updated_by: string | null }>(
    'select rev, updated_at, updated_by from sync_revisions where school_id = app.school_id() and table_name = $1 and entity_id = $2',
    [table, entityId]);
}

/** Validate the caller may write this table, and (for owned tables) owns the row. */
function assertCanPush(ctx: TenantCtx, table: string, payload: Record<string, unknown> | undefined) {
  const required = TABLE_PERMISSIONS[table];
  if (!required) throw invalid(`Table ${table} is not synchronizable.`, 'table');
  const ok = required.includes('member') || required.some((p) => p !== 'member' && ctx.can(p as Permission));
  if (!ok) throw forbidden(`You do not have permission to change ${table}.`);
  const own = OWNERSHIP[table];
  if (own && !ctx.isStaff) {
    if (!payload || payload[own.col] == null) throw forbidden(`You can only synchronise your own ${table}.`);
  }
}

/** Resolve the id a non-staff member owns for an ownership column. */
async function ownedId(tx: Tx, ctx: TenantCtx, resolve: 'user' | 'student'): Promise<string | null> {
  if (resolve === 'user') return ctx.user.id;
  const row = await tx.maybe<{ id: string }>('select id from students where school_id = app.school_id() and user_id = app.user_id()');
  return row?.id ?? null;
}

/** Insert or update a covered row from a device payload. Returns the new revision. */
async function applyUpsert(tx: Tx, table: string, entityId: string, payload: Record<string, unknown>): Promise<number> {
  const cols = await tx.q<{ column_name: string }>(
    `select column_name from information_schema.columns
     where table_schema = 'public' and table_name = $1 and column_name not in ('school_id','id','created_at','updated_at')
     order by ordinal_position`, [table]);
  const valid = new Set(cols.map((c) => c.column_name));
  const keys = Object.keys(payload ?? {}).filter((k) => valid.has(k));
  // Keep only keys the table actually has, so jsonb_populate_record never sees an unknown field.
  const filtered = Object.fromEntries(keys.map((k) => [k, payload[k]]));
  const colList = ['id', ...keys].map(quoteIdent).join(', ');
  const selectList = [`$2::uuid as id`, ...keys.map((k) => `(src.r).${quoteIdent(k)}`)].join(', ');
  const updateList = keys.length ? keys.map((k) => `${quoteIdent(k)} = excluded.${quoteIdent(k)}`).join(', ') : 'id = excluded.id';
  const sql = `with src as (select jsonb_populate_record(null::${quoteIdent(table)}, $1::jsonb) as r)
    insert into ${quoteIdent(table)} (school_id, ${colList})
    select app.school_id(), ${selectList} from src
    on conflict (school_id, id) do update set ${updateList}
    returning id`;
  await tx.q(sql, [JSON.stringify(filtered), entityId]);
  const rev = await serverRev(tx, table, entityId);
  return rev?.rev ?? 0;
}

async function applyDelete(tx: Tx, table: string, entityId: string): Promise<number> {
  await tx.q(`delete from ${quoteIdent(table)} where school_id = app.school_id() and id = $1`, [entityId]);
  const rev = await serverRev(tx, table, entityId);
  return rev?.rev ?? 0;
}

async function recordConflict(tx: Tx, table: string, entityId: string, baseRev: number, clientPayload: unknown,
  serverRevRow: { rev: number } | null, serverPayload: unknown, actorId: string, auto = false) {
  const { id } = await tx.one<{ id: string }>(
    `insert into sync_conflicts (school_id, table_name, entity_id, base_rev, client_payload, server_rev, server_payload, actor_id, status)
     values (app.school_id(), $1, $2, $3, $4::jsonb, $5, $6::jsonb, $7, $8) returning id`,
    [table, entityId, baseRev, JSON.stringify(clientPayload ?? {}), serverRevRow?.rev ?? 0,
      serverPayload == null ? null : JSON.stringify(serverPayload), actorId, auto ? 'auto_resolved' : 'open']);
  return id;
}

/** Apply one pushed operation. Returns the outcome for the device. */
async function applyOp(tx: Tx, ctx: TenantCtx, op: z.infer<typeof pushOp>) {
  const cov = await coverage(tx, op.table);
  if (!cov) return { opId: op.opId, status: 'rejected', reason: 'table_not_syncable' };

  // Duplicate prevention: a replayed op id is recognised and its result returned.
  const prior = await tx.maybe<{ rev: number }>('select rev from sync_applied where school_id = app.school_id() and op_key = $1', [op.opId]);
  if (prior) return { opId: op.opId, status: 'applied', rev: prior.rev, duplicate: true };

  assertCanPush(ctx, op.table, op.payload as Record<string, unknown> | undefined);

  // Ownership: a non-staff member may only push rows they own.
  const own = OWNERSHIP[op.table];
  if (own && !ctx.isStaff) {
    const expected = await ownedId(tx, ctx, own.resolve);
    const actual = op.payload ? (op.payload as Record<string, unknown>)[own.col] : null;
    if (!expected || actual !== expected) return { opId: op.opId, status: 'rejected', reason: 'not_owner' };
  }

  const srev = await serverRev(tx, op.table, op.entityId);
  const serverRevValue = srev?.rev ?? 0;

  // Already applied by an earlier request with a different op id: treat as applied.
  if (op.op === 'delete' && serverRevValue === 0 && op.baseRev === 0) {
    await tx.q('insert into sync_applied (school_id, op_key, table_name, entity_id, rev, actor_id) values (app.school_id(), $1, $2, $3, 0, app.user_id()) on conflict do nothing',
      [op.opId, op.table, op.entityId]);
    return { opId: op.opId, status: 'applied', rev: 0 };
  }

  if (op.op === 'delete') {
    if (serverRevValue === 0) {
      await tx.q('insert into sync_applied (school_id, op_key, table_name, entity_id, rev, actor_id) values (app.school_id(), $1, $2, $3, 0, app.user_id()) on conflict do nothing',
        [op.opId, op.table, op.entityId]);
      return { opId: op.opId, status: 'applied', rev: 0 };
    }
    if (op.baseRev !== serverRevValue) {
      const serverRow = await tx.maybe(`select * from ${quoteIdent(op.table)} where school_id = app.school_id() and id = $1`, [op.entityId]);
      const cid = await recordConflict(tx, op.table, op.entityId, op.baseRev, op.payload ?? { deleted: true }, srev, serverRow, ctx.user.id);
      return { opId: op.opId, status: 'conflict', conflictId: cid };
    }
    const rev = await applyDelete(tx, op.table, op.entityId);
    await tx.q('insert into sync_applied (school_id, op_key, table_name, entity_id, rev, actor_id) values (app.school_id(), $1, $2, $3, $4, app.user_id()) on conflict do nothing',
      [op.opId, op.table, op.entityId, rev]);
    return { opId: op.opId, status: 'applied', rev };
  }

  // upsert
  if (serverRevValue === 0) {
    if (op.baseRev !== 0) {
      const cid = await recordConflict(tx, op.table, op.entityId, op.baseRev, op.payload, srev, null, ctx.user.id);
      return { opId: op.opId, status: 'conflict', conflictId: cid };
    }
    const rev = await applyUpsert(tx, op.table, op.entityId, op.payload as Record<string, unknown>);
    await tx.q('insert into sync_applied (school_id, op_key, table_name, entity_id, rev, actor_id) values (app.school_id(), $1, $2, $3, $4, app.user_id()) on conflict do nothing',
      [op.opId, op.table, op.entityId, rev]);
    return { opId: op.opId, status: 'applied', rev };
  }

  if (op.baseRev === serverRevValue) {
    const rev = await applyUpsert(tx, op.table, op.entityId, op.payload as Record<string, unknown>);
    await tx.q('insert into sync_applied (school_id, op_key, table_name, entity_id, rev, actor_id) values (app.school_id(), $1, $2, $3, $4, app.user_id()) on conflict do nothing',
      [op.opId, op.table, op.entityId, rev]);
    return { opId: op.opId, status: 'applied', rev };
  }

  // serverRev > baseRev: the row changed elsewhere since the device read it.
  const serverRow = await tx.maybe(`select * from ${quoteIdent(op.table)} where school_id = app.school_id() and id = $1`, [op.entityId]);
  if (cov.mode === 'hold') {
    const cid = await recordConflict(tx, op.table, op.entityId, op.baseRev, op.payload, srev, serverRow, ctx.user.id);
    return { opId: op.opId, status: 'conflict', conflictId: cid };
  }
  // auto: last-write-wins, but only when the device's timestamp is demonstrably newer.
  const clientTs = op.updatedAt ? new Date(op.updatedAt) : null;
  const serverTs = srev?.updated_at ?? new Date(0);
  if (clientTs && clientTs.getTime() > serverTs.getTime()) {
    const rev = await applyUpsert(tx, op.table, op.entityId, op.payload as Record<string, unknown>);
    const cid = await recordConflict(tx, op.table, op.entityId, op.baseRev, op.payload, srev, serverRow, ctx.user.id, true);
    await tx.q('insert into sync_applied (school_id, op_key, table_name, entity_id, rev, actor_id) values (app.school_id(), $1, $2, $3, $4, app.user_id()) on conflict do nothing',
      [op.opId, op.table, op.entityId, rev]);
    return { opId: op.opId, status: 'applied', rev, autoResolved: true, conflictId: cid };
  }
  const cid = await recordConflict(tx, op.table, op.entityId, op.baseRev, op.payload, srev, serverRow, ctx.user.id);
  return { opId: op.opId, status: 'conflict', conflictId: cid };
}

export function syncRoutes(r: Router) {
  // Register / heartbeat a device. Any member may register their own device.
  r.post('/sync/devices', { perm: 'member', body: deviceInput, idempotent: true, summary: 'Register or heartbeat a sync device' }, async ({ tx, ctx, body }) => {
    const existing = await tx.maybe<{ user_id: string; revoked_at: Date | null }>('select user_id, revoked_at from sync_devices where school_id = app.school_id() and device_id = $1', [body.deviceId]);
    if (existing?.revoked_at) {
      await tx.audit('sync.device_heartbeat_revoked', 'sync_devices', body.deviceId, { kind: body.kind });
      throw forbidden('This device has been revoked.');
    }
    if (existing && existing.user_id !== ctx.user.id) {
      throw forbidden('This device is registered to another account.');
    }
    await tx.q(`insert into sync_devices (school_id, user_id, device_id, kind, name, app_version, last_seen)
      values (app.school_id(), app.user_id(), $1, $2, $3, $4, now())
      on conflict (school_id, device_id) do update set kind = excluded.kind, app_version = excluded.app_version, last_seen = now()`,
      [body.deviceId, body.kind, body.name, body.appVersion]);
    await tx.q('insert into sync_checkpoints (school_id, device_id) values (app.school_id(), $1) on conflict do nothing', [body.deviceId]);
    await tx.audit('sync.device_register', 'sync_devices', body.deviceId, { kind: body.kind, revoked: false });
    return { deviceId: body.deviceId, revoked: false, registered: !existing };
  });

  r.get('/sync/status', { perm: 'sync.manage', summary: 'Device and synchronization status for the dashboard' }, async ({ tx }) => {
    const devices = await tx.q(`select d.device_id, d.kind, d.name, d.app_version, d.last_seen, d.revoked_at, d.user_id,
      u.full_name, c.checkpoint, c.last_sync_at, c.last_error,
      (select count(*) from sync_changes sc where sc.school_id = d.school_id and sc.id > coalesce(c.checkpoint, 0)) as pending
      from sync_devices d left join sync_checkpoints c on c.school_id = d.school_id and c.device_id = d.device_id
      left join identity.users u on u.id = d.user_id
      where d.school_id = app.school_id() order by d.last_seen desc`);
    const conflicts = await tx.q(`select status, count(*)::int n from sync_conflicts where school_id = app.school_id() group by status order by 1`);
    const totals = await tx.one<{ changes: number; revisions: number; devices: number }>(
      `select (select count(*) from sync_changes where school_id = app.school_id()) as changes,
        (select count(*) from sync_revisions where school_id = app.school_id()) as revisions,
        (select count(*) from sync_devices where school_id = app.school_id()) as devices`);
    return { serverTime: new Date().toISOString(), devices, conflicts, totals };
  });

  // Push a batch of local changes. Idempotent: a replayed Idempotency-Key returns the cached result.
  r.post('/sync/push', { perm: 'member', body: pushInput, idempotent: true, summary: 'Push a batch of local changes to the server' }, async ({ tx, ctx, body }) => {
    const dev = await tx.maybe<{ revoked_at: Date | null }>('select revoked_at from sync_devices where school_id = app.school_id() and device_id = $1', [body.deviceId]);
    if (!dev) throw new HttpError(404, 'not_found', 'Device is not registered. Register it with POST /sync/devices first.');
    if (dev.revoked_at) throw forbidden('This device has been revoked.');
    const results = [];
    for (const op of body.ops) {
      try {
        results.push(await applyOp(tx, ctx, op));
      } catch (e: any) {
        results.push({ opId: op.opId, status: 'rejected', reason: e.status === 403 ? 'forbidden' : 'error', detail: e.message });
      }
    }
    const applied = results.filter((x) => x.status === 'applied').length;
    const conflicts = results.filter((x) => x.status === 'conflict').length;
    const rejected = results.filter((x) => x.status === 'rejected').length;
    return { results, applied, conflicts, rejected };
  });

  // Pull server changes newer than the device's checkpoint.
  r.get('/sync/pull', { perm: 'member', query: pullInput, summary: 'Pull server changes newer than a checkpoint' }, async ({ tx, ctx, query }) => {
    const dev = await tx.maybe<{ revoked_at: Date | null }>('select revoked_at from sync_devices where school_id = app.school_id() and device_id = $1', [query.deviceId]);
    if (!dev) throw new HttpError(404, 'not_found', 'Device is not registered. Register it with POST /sync/devices first.');
    if (dev.revoked_at) throw forbidden('This device has been revoked.');
    const changes = await tx.q(`select id, table_name, entity_id, rev, op, payload, actor_id, mode, created_at
      from sync_changes where school_id = app.school_id() and id > $1 order by id limit 500`, [query.since]);
    const checkpoint = changes.length ? changes[changes.length - 1].id : query.since;
    await tx.q(`insert into sync_checkpoints (school_id, device_id, checkpoint, last_sync_at, last_error)
      values (app.school_id(), $1, $2, now(), null)
      on conflict (school_id, device_id) do update set checkpoint = excluded.checkpoint, last_sync_at = now(), last_error = null`,
      [query.deviceId, checkpoint]);
    const openConflicts = await tx.q(`select id, table_name, entity_id, status, created_at from sync_conflicts
      where school_id = app.school_id() and status = 'open' order by created_at desc limit 100`);
    return { checkpoint, changes, conflicts: openConflicts };
  });

  r.get('/sync/conflicts', { perm: 'sync.manage', summary: 'List synchronization conflicts awaiting review' }, async ({ tx, query }) => {
    const q = z.object({ status: z.enum(['open', 'auto_resolved', 'resolved', 'discarded']).default('open') }).parse(query);
    const rows = await tx.q(`select c.id, c.table_name, c.entity_id, c.base_rev, c.server_rev, c.status, c.actor_id, c.created_at,
      u.full_name as actor_name, r.full_name as resolved_by_name, c.resolution
      from sync_conflicts c left join identity.users u on u.id = c.actor_id left join identity.users r on r.id = c.resolved_by
      where c.school_id = app.school_id() and c.status = $1 order by c.created_at desc limit 200`, [q.status]);
    return { items: rows };
  });

  r.get('/sync/conflicts/:id', { perm: 'sync.manage', summary: 'One conflict with original and proposed values' }, async ({ tx, params }) => {
    return tx.one(`select c.*, au.full_name as actor_name, ru.full_name as resolved_by_name
      from sync_conflicts c left join identity.users au on au.id = c.actor_id left join identity.users ru on ru.id = c.resolved_by
      where c.school_id = app.school_id() and c.id = $1`, [params.id]);
  });

  r.post('/sync/conflicts/:id/resolve', { perm: 'sync.manage', body: resolveInput, summary: 'Resolve a held conflict' }, async ({ tx, ctx, params, body }) => {
    const conflict = await tx.one<{ table_name: string; entity_id: string; status: string; client_payload: any; server_rev: number }>(
      `select table_name, entity_id, status, client_payload, server_rev from sync_conflicts where school_id = app.school_id() and id = $1`, [params.id]);
    if (conflict.status !== 'open') throw invalid('This conflict has already been resolved.', 'status');
    if (body.resolution === 'accept_client') {
      const rev = await applyUpsert(tx, conflict.table_name, conflict.entity_id, conflict.client_payload);
      await tx.q(`update sync_conflicts set status = 'resolved', resolution = $2::jsonb, resolved_by = app.user_id(), resolved_at = now() where school_id = app.school_id() and id = $1`,
        [params.id, JSON.stringify({ choice: 'accept_client', note: body.note ?? null, rev })]);
    } else if (body.resolution === 'discard') {
      await tx.q(`update sync_conflicts set status = 'discarded', resolution = $2::jsonb, resolved_by = app.user_id(), resolved_at = now() where school_id = app.school_id() and id = $1`,
        [params.id, JSON.stringify({ choice: 'discard', note: body.note ?? null })]);
    } else {
      // accept_server: keep the server row, discard the client's proposed value.
      await tx.q(`update sync_conflicts set status = 'resolved', resolution = $2::jsonb, resolved_by = app.user_id(), resolved_at = now() where school_id = app.school_id() and id = $1`,
        [params.id, JSON.stringify({ choice: 'accept_server', note: body.note ?? null, server_rev: conflict.server_rev })]);
    }
    await tx.audit('sync.conflict_resolve', 'sync_conflicts', params.id, { resolution: body.resolution });
    return { id: params.id, resolution: body.resolution };
  });

  r.post('/sync/devices/:device_id/revoke', { perm: 'sync.manage', summary: 'Revoke a registered device' }, async ({ tx, params }) => {
    const row = await tx.one<{ device_id: string }>('select device_id from sync_devices where school_id = app.school_id() and device_id = $1', [params.device_id]);
    await tx.q('update sync_devices set revoked_at = now() where school_id = app.school_id() and device_id = $1', [row.device_id]);
    await tx.audit('sync.device_revoke', 'sync_devices', params.device_id, {});
    return { deviceId: params.device_id, revoked: true };
  });
}
