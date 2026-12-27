/**
 * Offline store. Everything is encrypted with AES-GCM before it reaches IndexedDB, under a key that
 * the browser will not export. Only the paths in CACHEABLE are ever kept, they expire, and signing out
 * or signing in as someone else erases them. This protects a copied profile folder or a shared device
 * after sign-out; it cannot protect against someone using an unlocked, signed-in device.
 */
export const OFFLINE_HOURS = 72;
const ID = '[0-9a-f-]{36}';
const CACHEABLE = new RegExp(`^/api/v1/(auth/me|schools/${ID}(/(home|academics|courses|courses/${ID}|lessons/${ID}|timetable|announcements|events|attendance/register|attendance/day|grade-bands))?)(\\?|$)`);
export const cacheable = (url: string) => CACHEABLE.test(url);

type Sealed = { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer };
export interface Queued { id: string; user: string; method: string; url: string; label: string; at: number; error?: string }
interface QueuedRow extends Queued { body: Sealed }

let dbp: Promise<IDBDatabase> | null = null;
const db = () => (dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open('elimuvex', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('keys'); r.result.createObjectStore('cache'); r.result.createObjectStore('queue', { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((ok, no) => { const t = d.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => ok(r.result); t.onerror = () => no(t.error); t.onabort = () => no(t.error); });
}
async function key(): Promise<CryptoKey> {
  const have = await run<CryptoKey | undefined>('keys', 'readonly', (s) => s.get('k'));
  if (have) return have;
  const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await run('keys', 'readwrite', (s) => s.put(made, 'k'));
  return made;
}
const bytes = (v: string) => new TextEncoder().encode(v);
async function seal(value: unknown, context: string): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes(context) }, await key(), bytes(JSON.stringify(value))) };
}
async function unseal<T>(s: Sealed, context: string): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv, additionalData: bytes(context) }, await key(), s.data)));
}
/** Money never goes into the offline store, including the balances shown on the home page. */
function strip(url: string, data: any) {
  if (!/\/home(\?|$)/.test(url)) return data;
  const { finance, ...rest } = data;
  return { ...rest, students: rest.students?.map(({ balance_minor, ...s }: any) => s) };
}

let wipes = 0;
/** Read before a request starts and passed to keep(), so an answer that arrives after sign-out is not saved. */
export const session = () => wipes;
export async function keep(user: string, url: string, data: unknown, since = wipes): Promise<void> {
  if (!cacheable(url) || since !== wipes) return;
  const k = `${user} ${url}`;
  const sealed = await seal(strip(url, data), k);
  if (since === wipes) await run('cache', 'readwrite', (s) => s.put({ ...sealed, at: Date.now() }, k));
}
export async function recall<T>(user: string, url: string): Promise<{ data: T; at: number } | null> {
  const k = `${user} ${url}`, row = await run<any>('cache', 'readonly', (s) => s.get(k));
  if (!row) return null;
  if (Date.now() - row.at > OFFLINE_HOURS * 3_600_000) { await run('cache', 'readwrite', (s) => s.delete(k)); return null; }
  return unseal<T>(row, k).then((data) => ({ data, at: row.at }), () => null);
}
export const clearCache = () => run('cache', 'readwrite', (s) => s.clear());
/** Forget everything, including the key, so whatever remains on disk is unreadable. */
export async function wipe(): Promise<void> { wipes++; for (const s of ['cache', 'queue', 'keys']) await run(s, 'readwrite', (x) => x.clear()); }

export async function enqueue(q: Queued & { body: unknown }): Promise<void> { const { body, ...rest } = q; const sealed = await seal(body, q.id); await run('queue', 'readwrite', (s) => s.put({ ...rest, body: sealed })); }
export async function queued(user: string): Promise<Queued[]> { return (await run<QueuedRow[]>('queue', 'readonly', (s) => s.getAll())).filter((q) => q.user === user).sort((a, b) => a.at - b.at).map(({ body, ...q }) => q); }
export async function queuedBody(id: string): Promise<unknown> { const q = await run<QueuedRow>('queue', 'readonly', (s) => s.get(id)); return unseal(q.body, id); }
export const dequeue = (id: string) => run('queue', 'readwrite', (s) => s.delete(id));
export async function markFailed(id: string, error: string | undefined): Promise<void> { const q = await run<QueuedRow>('queue', 'readonly', (s) => s.get(id)); if (q) await run('queue', 'readwrite', (s) => s.put({ ...q, error })); }
/** Unsent work belongs to the person who did it. If someone else signs in here, it is erased. */
export async function claimFor(user: string): Promise<void> { const last = localStorage.getItem('evx-user'); if (last && last !== user) await wipe(); localStorage.setItem('evx-user', user); }
