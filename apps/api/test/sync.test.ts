import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '../src/client.ts';
import { makeSchool, type School } from './fixture.ts';

/**
 * End-to-end synchronization tests against the real API and the real database.
 * Every assertion goes through the HTTP layer (the same path a device uses), so
 * nothing here is simulated.
 */
let a: School, b: School;
beforeAll(async () => { [a, b] = [await makeSchool(), await makeSchool()]; });

const register = (c: Client, deviceId: string, kind = 'web') => c.post('/sync/devices', { deviceId, kind, name: 'test', appVersion: '1.0' });

describe('sync: device registry and status', () => {
  it('registers a device and reports it in status', async () => {
    await register(a.owner, 'dev-owner-1');
    const status = await a.owner.get('/sync/status');
    const dev = status.devices.find((d: any) => d.device_id === 'dev-owner-1');
    expect(dev).toBeTruthy();
    expect(dev.revoked_at).toBeNull();
    expect(status.totals.devices).toBeGreaterThanOrEqual(1);
  });

  it('requires sync.manage to read status', async () => {
    expect(await a.teacher.status('GET', '/sync/status')).toBe(403);
  });
});

describe('sync: push, pull and acknowledgement', () => {
  it('pushes a new record, acknowledges it, and it appears in the pull feed', async () => {
    await register(a.owner, 'dev-push-1');
    const id = randomUUID();
    const push = await a.owner.post('/sync/push', {
      deviceId: 'dev-push-1',
      ops: [{ opId: 'op-1', table: 'subjects', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'Physics', code: 'PHY' } }],
    });
    expect(push.applied).toBe(1);
    expect(push.results[0].status).toBe('applied');
    expect(push.results[0].rev).toBe(1);

    const pull = await a.owner.get('/sync/pull?since=0&deviceId=dev-push-1');
    expect(pull.checkpoint).toBeGreaterThan(0);
    const change = pull.changes.find((c: any) => c.entity_id === id);
    expect(change).toBeTruthy();
    expect(change.op).toBe('insert');
    expect(change.payload.name).toBe('Physics');

    // The acknowledgement is durable: a second pull from the same checkpoint returns nothing new.
    const pull2 = await a.owner.get(`/sync/pull?since=${pull.checkpoint}&deviceId=dev-push-1`);
    expect(pull2.changes).toHaveLength(0);
  });

  it('prevents duplicate submissions with the same operation id', async () => {
    await register(a.owner, 'dev-dup-1');
    const id = randomUUID();
    const op = { opId: 'op-dup', table: 'subjects', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'Chemistry', code: 'CHE' } };
    const first = await a.owner.post('/sync/push', { deviceId: 'dev-dup-1', ops: [op] });
    expect(first.results[0].status).toBe('applied');
    const second = await a.owner.post('/sync/push', { deviceId: 'dev-dup-1', ops: [op] });
    expect(second.results[0].status).toBe('applied');
    expect(second.results[0].duplicate).toBe(true);
  });

  it('propagates deletions as tombstones', async () => {
    await register(a.owner, 'dev-del-1');
    const id = randomUUID();
    await a.owner.post('/sync/push', { deviceId: 'dev-del-1', ops: [{ opId: 'op-create', table: 'subjects', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'DeleteMe', code: 'DEL' } }] });
    const del = await a.owner.post('/sync/push', { deviceId: 'dev-del-1', ops: [{ opId: 'op-delete', table: 'subjects', entityId: id, baseRev: 1, op: 'delete' }] });
    expect(del.results[0].status).toBe('applied');
    const pull = await a.owner.get('/sync/pull?since=0&deviceId=dev-del-1');
    const tombstone = pull.changes.filter((c: any) => c.entity_id === id).pop();
    expect(tombstone.op).toBe('delete');
    expect(tombstone.payload.deleted).toBe(true);
  });
});

describe('sync: conflict detection and resolution', () => {
  it('auto-resolves a divergent auto-table write when the client timestamp is newer', async () => {
    await register(a.owner, 'dev-lww-1');
    await register(a.owner, 'dev-lww-2');
    const id = randomUUID();
    // Device A creates the record.
    await a.owner.post('/sync/push', { deviceId: 'dev-lww-1', ops: [{ opId: 'a1', table: 'subjects', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'Original', code: 'LWW' } }] });
    // Device B edits it offline with a newer timestamp; baseRev is stale (0).
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const res = await a.owner.post('/sync/push', { deviceId: 'dev-lww-2', ops: [{ opId: 'b1', table: 'subjects', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'ClientWins', code: 'LWW' }, updatedAt: future }] });
    expect(res.results[0].status).toBe('applied');
    expect(res.results[0].autoResolved).toBe(true);
    // An audit trail of the auto-resolution is recorded.
    const conflicts = await a.owner.get('/sync/conflicts?status=auto_resolved');
    expect(conflicts.items.some((c: any) => c.entity_id === id)).toBe(true);
  });

  it('holds a divergent auto-table write when the client timestamp is not newer', async () => {
    await register(a.owner, 'dev-hold-1');
    await register(a.owner, 'dev-hold-2');
    const id = randomUUID();
    await a.owner.post('/sync/push', { deviceId: 'dev-hold-1', ops: [{ opId: 'h1', table: 'subjects', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'Server', code: 'HOLD' } }] });
    // No updatedAt: the server cannot prove the client is newer, so it holds.
    const res = await a.owner.post('/sync/push', { deviceId: 'dev-hold-2', ops: [{ opId: 'h2', table: 'subjects', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'Client', code: 'HOLD' } }] });
    expect(res.results[0].status).toBe('conflict');
    const conflicts = await a.owner.get('/sync/conflicts?status=open');
    const held = conflicts.items.find((c: any) => c.entity_id === id);
    expect(held).toBeTruthy();
    // The server row was not overwritten.
    const detail = await a.owner.get(`/sync/conflicts/${held.id}`);
    expect(detail.server_payload.name).toBe('Server');
    expect(detail.client_payload.name).toBe('Client');
  });

  it('never silently overwrites a sensitive hold-table write', async () => {
    await register(a.owner, 'dev-fee-1');
    await register(a.owner, 'dev-fee-2');
    const id = randomUUID();
    await a.owner.post('/sync/push', { deviceId: 'dev-fee-1', ops: [{ opId: 'f1', table: 'fee_items', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'Tuition', amount_minor: 100000 } }] });
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const res = await a.owner.post('/sync/push', { deviceId: 'dev-fee-2', ops: [{ opId: 'f2', table: 'fee_items', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'Tuition-Changed', amount_minor: 200000 }, updatedAt: future }] });
    // Even with a newer timestamp, a hold table is never auto-merged.
    expect(res.results[0].status).toBe('conflict');
  });

  it('resolves a held conflict by accepting the client value', async () => {
    await register(a.owner, 'dev-res-1');
    const id = randomUUID();
    await a.owner.post('/sync/push', { deviceId: 'dev-res-1', ops: [{ opId: 'r1', table: 'fee_items', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'Before', amount_minor: 1000 } }] });
    await a.owner.post('/sync/push', { deviceId: 'dev-res-1', ops: [{ opId: 'r2', table: 'fee_items', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'After', amount_minor: 2000 } }] });
    const conflicts = await a.owner.get('/sync/conflicts?status=open');
    const held = conflicts.items.find((c: any) => c.entity_id === id);
    expect(held).toBeTruthy();
    const resolved = await a.owner.post(`/sync/conflicts/${held.id}/resolve`, { resolution: 'accept_client', note: 'reviewed' });
    expect(resolved.resolution).toBe('accept_client');
    const after = await a.owner.get(`/sync/conflicts/${held.id}`);
    expect(after.status).toBe('resolved');
  });
});

describe('sync: security and isolation', () => {
  it('rejects pushes from an unregistered device', async () => {
    const res = await a.owner.status('POST', '/sync/push', { deviceId: 'never-registered', ops: [{ opId: 'x', table: 'subjects', entityId: randomUUID(), baseRev: 0, op: 'upsert', payload: { id: randomUUID(), name: 'X', code: 'X1' } }] });
    expect(res).toBe(404);
  });

  it('blocks a revoked device from pushing and pulling', async () => {
    await register(a.owner, 'dev-revoked');
    await a.owner.post('/sync/devices/dev-revoked/revoke');
    expect(await a.owner.status('POST', '/sync/push', { deviceId: 'dev-revoked', ops: [{ opId: 'x', table: 'subjects', entityId: randomUUID(), baseRev: 0, op: 'upsert', payload: { id: randomUUID(), name: 'X', code: 'X2' } }] })).toBe(403);
    expect(await a.owner.status('GET', '/sync/pull?since=0&deviceId=dev-revoked')).toBe(403);
  });

  it('enforces per-table permissions on pushed operations', async () => {
    await register(a.student, 'dev-student');
    // A student has no students.write, so pushing a subject is refused.
    const res = await a.student.post('/sync/push', { deviceId: 'dev-student', ops: [{ opId: 's1', table: 'subjects', entityId: randomUUID(), baseRev: 0, op: 'upsert', payload: { id: randomUUID(), name: 'Nope', code: 'NOPE' } }] });
    expect(res.results[0].status).toBe('rejected');
    expect(res.results[0].reason).toBe('forbidden');
  });

  it('keeps synchronization data isolated between schools', async () => {
    await register(a.owner, 'dev-iso-a');
    const id = randomUUID();
    await a.owner.post('/sync/push', { deviceId: 'dev-iso-a', ops: [{ opId: 'iso1', table: 'subjects', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'SchoolA', code: 'ISOA' } }] });
    await register(b.owner, 'dev-iso-b');
    const pullB = await b.owner.get('/sync/pull?since=0&deviceId=dev-iso-b');
    expect(pullB.changes.some((c: any) => c.entity_id === id)).toBe(false);
    const conflictsB = await b.owner.get('/sync/conflicts?status=open');
    expect(conflictsB.items.some((c: any) => c.entity_id === id)).toBe(false);
    // School B's status lists only its own devices.
    const statusB = await b.owner.get('/sync/status');
    expect(statusB.devices.some((d: any) => d.device_id === 'dev-iso-a')).toBe(false);
  });
});

describe('sync: account-related changes', () => {
  it('propagates a role-definition change to a device', async () => {
    await register(a.owner, 'dev-acct-roles');
    const id = randomUUID();
    const push = await a.owner.post('/sync/push', {
      deviceId: 'dev-acct-roles',
      ops: [{ opId: 'a-role-1', table: 'roles', entityId: id, baseRev: 0, op: 'upsert', payload: { id, name: 'Houseparent', description: 'Looks after a house', permissions: [] } }],
    });
    expect(push.applied).toBe(1);
    const pull = await a.owner.get('/sync/pull?since=0&deviceId=dev-acct-roles');
    const change = pull.changes.find((c: any) => c.entity_id === id);
    expect(change).toBeTruthy();
    expect(change.table_name).toBe('roles');
    expect(change.payload.name).toBe('Houseparent');
  });

  it('propagates a membership change made on the server to a device', async () => {
    await register(a.owner, 'dev-acct-mem');
    // A real account-related change: suspend a member on the server. The sync
    // trigger records it, and a device pulling the feed receives the update.
    const members = (await a.owner.get('/members')).items;
    const target = members.find((m: any) => m.full_name === 'Tom Teacher');
    expect(target).toBeTruthy();
    await a.owner.patch(`/members/${target.id}`, { status: 'suspended' });
    try {
      const pull = await a.owner.get('/sync/pull?since=0&deviceId=dev-acct-mem');
      // The feed carries every change since checkpoint 0; find the update op
      // (the original membership creation is an insert, the suspend is an update).
      const change = pull.changes.filter((c: any) => c.table_name === 'memberships' && c.entity_id === target.id).pop();
      expect(change).toBeTruthy();
      expect(change.op).toBe('update');
      expect(change.payload.status).toBe('suspended');
      expect(change.payload.user_id).toBe(target.user_id);
    } finally {
      // Restore so other tests are unaffected.
      await a.owner.patch(`/members/${target.id}`, { status: 'active' });
    }
  });

  it('rejects a push to a non-syncable account table', async () => {
    await register(a.owner, 'dev-acct-nolink');
    // membership_roles is intentionally not syncable (composite key, no id column).
    const res = await a.owner.post('/sync/push', {
      deviceId: 'dev-acct-nolink',
      ops: [{ opId: 'a-nolink-1', table: 'membership_roles', entityId: 'x:y', baseRev: 0, op: 'upsert', payload: { membership_id: randomUUID(), role_id: randomUUID() } }],
    });
    expect(res.results[0].status).toBe('rejected');
    expect(res.results[0].reason).toBe('table_not_syncable');
  });

  it('rejects an unauthorized account-table push', async () => {
    await register(a.teacher, 'dev-acct-noauth');
    // A teacher has no roles.manage, so pushing a role definition is refused.
    const res = await a.teacher.post('/sync/push', {
      deviceId: 'dev-acct-noauth',
      ops: [{ opId: 'a-noauth-1', table: 'roles', entityId: randomUUID(), baseRev: 0, op: 'upsert', payload: { id: randomUUID(), name: 'Nope', permissions: [] } }],
    });
    expect(res.results[0].status).toBe('rejected');
    expect(res.results[0].reason).toBe('forbidden');
  });
});
