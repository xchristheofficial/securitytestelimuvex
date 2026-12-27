import { useSyncExternalStore } from 'react';
import { API_BASE, authHeaders, saveBlob } from './native.ts';
import { cacheable, dequeue, enqueue, keep, markFailed, queued, queuedBody, recall, session, type Queued } from './offline.ts';
import { pull, startSync } from './sync.ts';

export type Row = Record<string, any>;
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly issues: { path: string; message: string }[] = []) { super(message); }
}
export class Offline extends Error { constructor(reading = true) { super(reading ? 'You are offline, and this page was not saved on this device.' : `ELIMUVEX could not be reached${API_BASE ? ` at ${API_BASE}` : ''}. Check the connection and try again.`); } }

// ---- connection and queue state shown in the interface -------------------------
export interface Status { online: boolean; stale: number | null; queue: Queued[]; syncing: boolean }
let status: Status = { online: true, stale: null, queue: [], syncing: false };
const listeners = new Set<() => void>();
const set = (p: Partial<Status>) => { status = { ...status, ...p }; listeners.forEach((l) => l()); };
export const useStatus = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => status);

let user = '';
let onSignedOut: () => void = () => {};
export const setApiUser = (id: string, signedOut: () => void) => { user = id; onSignedOut = signedOut; if (id) { startSync(); void refreshQueue().then(flush); } else set({ queue: [] }); };
const refreshQueue = async () => set({ queue: user ? await queued(user).catch(() => []) : [] });

/** A weak signal often stalls a connection without closing it. Giving up is what lets the saved copy appear, and lets work go into the queue. */
const PATIENCE = { read: 20_000, queueable: 20_000, write: 60_000 };
async function send(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<any> {
  const form = body instanceof FormData, lost = () => { set({ online: false }); return new Offline(method === 'GET'); };
  // Uploads may take as long as they need.
  const signal = form ? undefined : AbortSignal.timeout(method === 'GET' ? PATIENCE.read : headers['idempotency-key'] ? PATIENCE.queueable : PATIENCE.write);
  let r: Response;
  try {
    r = await fetch(API_BASE + url, { method, signal, credentials: API_BASE ? 'omit' : 'same-origin', headers: { 'x-evx': '1', ...authHeaders(), ...(body !== undefined && !form ? { 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
  } catch { throw lost(); }
  // A proxy answering for a server that is down is the same as being offline.
  if ([502, 503, 504].includes(r.status) && !r.headers.get('content-type')?.includes('json')) throw lost();
  // A reply that is not JSON is odd but complete. Anything else means it was cut off on the way.
  const data = r.status === 204 ? null : await r.json().catch((e) => { if (e instanceof SyntaxError && !signal?.aborted) return null; throw lost(); });
  if (!status.online) { set({ online: true }); void flush(); }
  if (r.status === 204) return null;
  if (!r.ok) {
    const e = data?.error ?? {};
    if (e.code === 'signed_out' && user) onSignedOut();
    throw new ApiError(r.status, e.code ?? 'error', e.message ?? `The server answered ${r.status}.`, e.issues);
  }
  return data;
}

/** Read. Falls back to the encrypted copy on this device when the network is gone. */
export async function get<T = any>(url: string, asUser = user): Promise<T> {
  const since = session();
  try {
    const data = await send('GET', url);
    if (asUser && cacheable(url)) void keep(asUser, url, data, since).catch(() => {});
    if (status.stale) set({ stale: null });
    return data;
  } catch (e) {
    if (!(e instanceof Offline) || !asUser) throw e;
    const saved = await recall<T>(asUser, url).catch(() => null);
    if (!saved) throw e;
    set({ stale: status.stale ? Math.min(status.stale, saved.at) : saved.at });
    return saved.data;
  }
}
/** Files need the same sign-in as everything else, so they are fetched rather than linked. */
export async function fetchBlob(url: string): Promise<Blob> {
  const r = await fetch(API_BASE + url, { credentials: API_BASE ? 'omit' : 'same-origin', headers: { 'x-evx': '1', ...authHeaders() } }).catch(() => { throw new Offline(); });
  if (!r.ok) throw new ApiError(r.status, 'error', (await r.json().catch(() => null))?.error?.message ?? 'The file could not be opened.');
  return r.blob();
}
export async function download(url: string, name: string): Promise<void> { await saveBlob(await fetchBlob(url), name); }
export const write = (method: string, url: string, body?: unknown) => send(method, url, body ?? (method === 'DELETE' ? undefined : {}));

/**
 * Write something that must survive a dead connection. The idempotency key is chosen before the first
 * attempt, so if the reply is lost after the server saved it, the retry does not save it twice.
 */
export async function writeOrQueue(method: string, url: string, body: unknown, label: string): Promise<{ queued: boolean; data?: any }> {
  const id = crypto.randomUUID();
  try { return { queued: false, data: await send(method, url, body, { 'idempotency-key': id }) }; } catch (e) {
    if (!(e instanceof Offline)) throw e;
    await enqueue({ id, user, method, url, label, at: Date.now(), body });
    await refreshQueue();
    return { queued: true };
  }
}
let flushing: Promise<void> | null = null;
/** Send waiting changes in the order they were made. A refused change is kept, with the reason, for the person to decide. */
export function flush(): Promise<void> {
  return (flushing ??= (async () => {
    try {
      const waiting = (user ? await queued(user) : []).filter((q) => !q.error);
      if (waiting.length) {
        set({ syncing: true });
        for (const q of waiting) {
          try { await send(q.method, q.url, await queuedBody(q.id), { 'idempotency-key': q.id }); await dequeue(q.id); } catch (e) {
            if (e instanceof Offline || (e instanceof ApiError && (e.status === 401 || e.status === 429 || e.status >= 500))) break;
            await markFailed(q.id, (e as Error).message);
          }
        }
      }
      // Download server changes newer than the checkpoint, then apply them locally.
      await pull().catch(() => {});
      window.dispatchEvent(new Event('evx-synced'));
    } finally { flushing = null; set({ syncing: false }); await refreshQueue(); }
  })());
}
export const discard = async (id: string) => { await dequeue(id); await refreshQueue(); };
export const retry = async (id: string) => { await markFailed(id, undefined); await flush(); };
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { void flush(); });
  window.addEventListener('offline', () => set({ online: false }));
  setInterval(() => { if (user && (status.queue.some((q) => !q.error) || !status.online)) void send('GET', '/api/v1/public/config').then(flush, () => {}); }, 20_000);
}
