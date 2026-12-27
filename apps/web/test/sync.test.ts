import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSyncStores, deviceId, getEntity, getRev, getSyncStatus, listOpenConflicts, pull, pushOps, resolveConflict } from '../src/lib/sync.ts';

/**
 * Web-side synchronization engine tests. They run against the real IndexedDB
 * (fake-indexeddb) and a mocked fetch, so the local database, checkpoint,
 * revision map and conflict handling are exercised for real — only the network
 * is stubbed.
 */

function mockResponse(data: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => data } as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(async () => {
  localStorage.clear();
  await clearSyncStores();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('sync engine: local database', () => {
  it('keeps a stable device id across calls', () => {
    const a = deviceId(), b = deviceId();
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('applies pulled changes to the local entity cache and advances the checkpoint', async () => {
    const changes = [
      { table_name: 'subjects', entity_id: 'id1', rev: 1, op: 'insert', payload: { id: 'id1', name: 'Physics' } },
      { table_name: 'subjects', entity_id: 'id2', rev: 2, op: 'delete', payload: { deleted: true } },
    ];
    fetchMock.mockResolvedValue(mockResponse({ checkpoint: 7, changes, conflicts: [] }));

    const res = await pull();
    expect(res.applied).toBe(2);

    expect(await getEntity('subjects', 'id1')).toEqual({ id: 'id1', name: 'Physics' });
    expect(await getEntity('subjects', 'id2')).toBeNull();
    expect(await getRev('subjects', 'id1')).toBe(1);
    expect(getSyncStatus().checkpoint).toBe(7);
    expect(getSyncStatus().lastSyncAt).not.toBeNull();
  });

  it('updates an existing entity and clears it on a tombstone', async () => {
    fetchMock.mockResolvedValue(mockResponse({ checkpoint: 1, changes: [{ table_name: 'students', entity_id: 's1', rev: 1, op: 'insert', payload: { id: 's1', first_name: 'A' } }], conflicts: [] }));
    await pull();
    expect(await getEntity('students', 's1')).toEqual({ id: 's1', first_name: 'A' });

    fetchMock.mockResolvedValue(mockResponse({ checkpoint: 2, changes: [{ table_name: 'students', entity_id: 's1', rev: 2, op: 'update', payload: { id: 's1', first_name: 'B' } }], conflicts: [] }));
    await pull();
    expect(await getEntity('students', 's1')).toEqual({ id: 's1', first_name: 'B' });

    fetchMock.mockResolvedValue(mockResponse({ checkpoint: 3, changes: [{ table_name: 'students', entity_id: 's1', rev: 3, op: 'delete', payload: { deleted: true } }], conflicts: [] }));
    await pull();
    expect(await getEntity('students', 's1')).toBeNull();
  });

  it('records acknowledged revisions and surfaces conflicts from a push', async () => {
    fetchMock.mockResolvedValue(mockResponse({
      results: [
        { opId: 'o1', status: 'applied', rev: 5 },
        { opId: 'o2', status: 'conflict', conflictId: 'c-1' },
      ], applied: 1, conflicts: 1, rejected: 0,
    }));
    const res = await pushOps([
      { opId: 'o1', table: 'subjects', entityId: 'id1', baseRev: 4, op: 'upsert', payload: { id: 'id1' } },
      { opId: 'o2', table: 'fee_items', entityId: 'f1', baseRev: 0, op: 'upsert', payload: { id: 'f1' } },
    ]);
    expect(res.applied).toBe(1);
    expect(await getRev('subjects', 'id1')).toBe(5);
    const open = await listOpenConflicts();
    expect(open.some((c) => c.id === 'c-1')).toBe(true);
    expect(getSyncStatus().conflicts).toBe(1);
  });

  it('resolves a conflict and clears it from the open list', async () => {
    fetchMock.mockResolvedValue(mockResponse({ results: [{ opId: 'o', status: 'conflict', conflictId: 'c-2' }], applied: 0, conflicts: 1, rejected: 0 }));
    await pushOps([{ opId: 'o', table: 'exams', entityId: 'e1', baseRev: 0, op: 'upsert', payload: { id: 'e1' } }]);
    expect((await listOpenConflicts()).some((c) => c.id === 'c-2')).toBe(true);

    fetchMock.mockResolvedValue(mockResponse({ id: 'c-2', resolution: 'accept_server' }));
    await resolveConflict('c-2', 'accept_server', 'kept server value');
    expect((await listOpenConflicts()).some((c) => c.id === 'c-2')).toBe(false);
    expect(getSyncStatus().conflicts).toBe(0);
  });

  it('reports an error and keeps the checkpoint when the server is unreachable', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    await expect(pull()).rejects.toThrow('offline');
    expect(getSyncStatus().lastError).toBeTruthy();
  });
});
