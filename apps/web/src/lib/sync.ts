/**
 * Device-side synchronization engine for the web app (and the Android WebView,
 * which reuses this same IndexedDB store).
 *
 * It owns a small persistent local database (its own IndexedDB database,
 * `elimuvex-sync`) holding:
 *   - meta:      the pull checkpoint, last sync time, last error, device id
 *   - revs:      table+entity -> revision, so later edits carry the right baseRev
 *   - entities:  the synced rows themselves, so they can be read offline
 *   - conflicts: conflicts surfaced to the device for review
 *
 * The engine registers the device, pulls server changes automatically when
 * connectivity returns, applies them to the local database, and exposes status
 * and conflict resolution. Writes continue to go through the existing queue
 * (lib/api.ts writeOrQueue/flush) which already provides idempotency, retries
 * and acknowledgement; this engine adds the pull side, checkpoints and conflict
 * handling on top, and the /sync/push protocol endpoint for batched pushes.
 */
import { useSyncExternalStore } from 'react';
import { API_BASE, authHeaders } from './native.ts';

export interface SyncStatus {
  deviceId: string;
  registered: boolean;
  online: boolean;
  syncing: boolean;
  checkpoint: number;
  lastSyncAt: number | null;
  lastError: string | null;
  pending: number;
  conflicts: number;
}

const DB_NAME = 'elimuvex-sync';
const DB_VERSION = 1;
const DEVICE_KEY = 'evx-device-id';

let dbp: Promise<IDBDatabase> | null = null;
const db = () => (dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open(DB_NAME, DB_VERSION);
  r.onupgradeneeded = () => {
    const d = r.result;
    if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
    if (!d.objectStoreNames.contains('revs')) d.createObjectStore('revs');
    if (!d.objectStoreNames.contains('entities')) d.createObjectStore('entities');
    if (!d.objectStoreNames.contains('conflicts')) d.createObjectStore('conflicts', { keyPath: 'id' });
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
}));
async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((ok, no) => { const t = d.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => ok(r.result); t.onerror = () => no(t.error); t.onabort = () => no(t.error); });
}

/** A stable per-device id, generated once and kept in localStorage. */
export const deviceId = (): string => {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) { id = crypto.randomUUID(); localStorage.setItem(DEVICE_KEY, id); }
  return id;
};

// ---- status -----------------------------------------------------------------
let status: SyncStatus = { deviceId: deviceId(), registered: false, online: true, syncing: false, checkpoint: 0, lastSyncAt: null, lastError: null, pending: 0, conflicts: 0 };
const listeners = new Set<() => void>();
const setStatus = (p: Partial<SyncStatus>) => { status = { ...status, ...p }; listeners.forEach((l) => l()); };
export const useSyncStatus = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => status);
export const getSyncStatus = () => status;

// ---- meta / revs / entities -------------------------------------------------
interface Meta { deviceId: string; checkpoint: number; lastSyncAt: number | null; lastError: string | null }
const loadMeta = async (): Promise<Meta> => (await run<Meta>('meta', 'readonly', (s) => s.get('meta'))) ?? { deviceId: deviceId(), checkpoint: 0, lastSyncAt: null, lastError: null };
const saveMeta = (m: Meta) => run('meta', 'readwrite', (s) => s.put(m, 'meta'));

const revKey = (table: string, entityId: string) => `${table}:${entityId}`;
export const getRev = async (table: string, entityId: string): Promise<number> => (await run<number | undefined>('revs', 'readonly', (s) => s.get(revKey(table, entityId)))) ?? 0;
const setRev = (table: string, entityId: string, rev: number) => run('revs', 'readwrite', (s) => s.put(rev, revKey(table, entityId)));

interface EntityRow { table: string; entityId: string; rev: number; op: string; payload: any; at: number }
const entityKey = (table: string, entityId: string) => `${table}:${entityId}`;
const putEntity = (row: EntityRow) => run('entities', 'readwrite', (s) => s.put(row, entityKey(row.table, row.entityId)));
const deleteEntity = (table: string, entityId: string) => run('entities', 'readwrite', (s) => s.delete(entityKey(table, entityId)));
export const getEntity = async <T = any>(table: string, entityId: string): Promise<T | null> => {
  const row = await run<EntityRow | undefined>('entities', 'readonly', (s) => s.get(entityKey(table, entityId)));
  return row && row.op !== 'delete' ? (row.payload as T) : null;
};

const listConflicts = async () => run<any[]>('conflicts', 'readonly', (s) => s.getAll());
const putConflicts = (rows: any[]) => db().then((d) => new Promise<void>((ok, no) => {
  const t = d.transaction('conflicts', 'readwrite');
  for (const r of rows) t.objectStore('conflicts').put(r);
  t.oncomplete = () => ok(); t.onerror = () => no(t.error); t.onabort = () => no(t.error);
}));

// ---- transport --------------------------------------------------------------
async function call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(API_BASE + path, {
    method, credentials: API_BASE ? 'omit' : 'same-origin',
    headers: { 'x-evx': '1', ...authHeaders(), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => { setStatus({ online: false }); throw new Error('offline'); });
  setStatus({ online: true });
  if (!r.ok) {
    const e = await r.json().catch(() => null);
    throw new Error(e?.error?.message ?? `sync ${r.status}`);
  }
  return r.status === 204 ? (null as T) : (await r.json() as T);
}

// ---- device registration ----------------------------------------------------
export async function registerDevice(kind: 'web' | 'android' = 'web'): Promise<void> {
  try {
    await call('POST', '/sync/devices', { deviceId: deviceId(), kind, name: navigator.userAgent.slice(0, 80), appVersion: '' });
    setStatus({ registered: true });
  } catch { setStatus({ registered: false }); }
}

// ---- pull and apply ---------------------------------------------------------
/** Pull server changes newer than the checkpoint and apply them locally. */
export async function pull(): Promise<{ applied: number; conflicts: number }> {
  const meta = await loadMeta();
  setStatus({ syncing: true });
  try {
    const res = await call<{ checkpoint: number; changes: any[]; conflicts: any[] }>('GET', `/sync/pull?since=${meta.checkpoint}&deviceId=${encodeURIComponent(deviceId())}`);
    const changes = Array.isArray(res.changes) ? res.changes : [];
    for (const c of changes) {
      if (c.op === 'delete') await deleteEntity(c.table_name, c.entity_id);
      else await putEntity({ table: c.table_name, entityId: c.entity_id, rev: c.rev, op: c.op, payload: c.payload, at: Date.now() });
      await setRev(c.table_name, c.entity_id, c.rev);
    }
    // Surface open conflicts for this school.
    const conflicts = await listConflicts();
    const seen = new Set(conflicts.map((c) => c.id));
    const pulledConflicts = Array.isArray(res.conflicts) ? res.conflicts : [];
    for (const c of pulledConflicts) if (!seen.has(c.id)) conflicts.push({ ...c, at: Date.now() });
    await putConflicts(conflicts);
    meta.checkpoint = typeof res.checkpoint === 'number' ? res.checkpoint : meta.checkpoint;
    meta.lastSyncAt = Date.now();
    meta.lastError = null;
    await saveMeta(meta);
    setStatus({ checkpoint: meta.checkpoint, lastSyncAt: meta.lastSyncAt, lastError: null, conflicts: conflicts.filter((c) => c.status === 'open').length, syncing: false });
    return { applied: changes.length, conflicts: pulledConflicts.length };
  } catch (e) {
    meta.lastError = (e as Error).message;
    await saveMeta(meta);
    setStatus({ lastError: meta.lastError, syncing: false });
    throw e;
  }
}

// ---- push (batched, protocol endpoint) --------------------------------------
export interface SyncOp { opId: string; table: string; entityId: string; baseRev: number; op: 'upsert' | 'delete'; payload?: any; updatedAt?: string }
export async function pushOps(ops: SyncOp[]): Promise<any> {
  const res = await call<any>('POST', '/sync/push', { deviceId: deviceId(), ops });
  for (const r of res.results) {
    if (r.status === 'applied' && r.rev != null) {
      // The ops here carry the table/entity; record the acknowledged revision.
      const op = ops.find((o) => o.opId === r.opId);
      if (op) await setRev(op.table, op.entityId, r.rev);
    }
  }
  const conflicts = await listConflicts();
  const seen = new Set(conflicts.map((c) => c.id));
  for (const r of res.results.filter((x: any) => x.status === 'conflict' && x.conflictId)) {
    const op = ops.find((o) => o.opId === r.opId);
    if (op && !seen.has(r.conflictId)) conflicts.push({ id: r.conflictId, table_name: op.table, entity_id: op.entityId, status: 'open', at: Date.now() });
  }
  await putConflicts(conflicts);
  setStatus({ conflicts: conflicts.filter((c) => c.status === 'open').length });
  return res;
}

// ---- conflict resolution (admin) -------------------------------------------
export async function resolveConflict(id: string, resolution: 'accept_server' | 'accept_client' | 'discard', note?: string): Promise<void> {
  await call('POST', `/sync/conflicts/${id}/resolve`, { resolution, note });
  const conflicts = await listConflicts();
  const i = conflicts.findIndex((c) => c.id === id);
  if (i >= 0) { conflicts[i] = { ...conflicts[i], status: resolution === 'discard' ? 'discarded' : 'resolved' }; }
  await putConflicts(conflicts);
  setStatus({ conflicts: conflicts.filter((c) => c.status === 'open').length });
}
export const listOpenConflicts = async () => (await listConflicts()).filter((c) => c.status === 'open');

// ---- one-shot sync ----------------------------------------------------------
let syncing: Promise<void> | null = null;
export function syncNow(): Promise<void> {
  return (syncing ??= (async () => {
    try { await registerDevice(); await pull(); } catch { /* status already updated */ } finally { syncing = null; }
  })());
}

// ---- lifecycle hooks --------------------------------------------------------
let started = false;
export function startSync(kind: 'web' | 'android' = 'web') {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener('online', () => { void syncNow(); });
  // Re-sync when the app returns to the foreground (mobile lifecycle). Guarded
  // for non-browser test environments that have no document.
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void syncNow(); });
    setInterval(() => { if (document.visibilityState !== 'hidden') void syncNow(); }, 30_000);
  }
  void registerDevice(kind);
}

/** Clear the local sync database. Used by tests and when a device is reset. */
export async function clearSyncStores(): Promise<void> {
  const d = await db();
  await Promise.all(['meta', 'revs', 'entities', 'conflicts'].map((s) => new Promise<void>((ok, no) => {
    const t = d.transaction(s, 'readwrite'); t.objectStore(s).clear();
    t.oncomplete = () => ok(); t.onerror = () => no(t.error); t.onabort = () => no(t.error);
  })));
  setStatus({ checkpoint: 0, lastSyncAt: null, lastError: null, conflicts: 0, registered: false, pending: 0 });
}
