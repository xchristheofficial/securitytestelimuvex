import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { flush, get, setApiUser, writeOrQueue } from '../src/lib/api.ts';
import * as store from '../src/lib/offline.ts';

// A real server that misbehaves the way a weak phone signal does: it takes the request and never answers, or stops halfway.
const S = '/api/v1/schools/11111111-1111-4111-8111-111111111111'; let mode = 'ok', server: Server; const got: { key?: string; body: string }[] = [];
beforeAll(async () => {
  server = createServer((q, r) => { let body = ''; q.on('data', (d) => (body += d)).on('end', () => {
    if (q.method === 'PUT') got.push({ key: q.headers['idempotency-key'] as string, body });
    if (mode === 'stalled') return;
    r.writeHead(200, { 'content-type': 'application/json', 'content-length': 11 });
    if (mode === 'cut') { r.write('{"a":'); setTimeout(() => r.destroy(), 20); } else r.end('{"a":"yes"}');
  }); });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const real = fetch, soon = AbortSignal.timeout.bind(AbortSignal), base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubGlobal('fetch', (u: string, o: RequestInit) => real(base + u, { ...o, credentials: undefined })); vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => soon(150));
});
afterAll(() => { server.closeAllConnections(); server.close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
beforeEach(async () => { mode = 'ok'; got.length = 0; await store.wipe(); setApiUser('u1', () => {}); });

for (const bad of ['stalled', 'cut']) {
  it(`shows the saved copy when the connection is ${bad}`, async () => {
    await get(`${S}/home`); await vi.waitFor(async () => expect(await store.recall('u1', `${S}/home`)).not.toBeNull());
    mode = bad; expect(await get(`${S}/home`)).toEqual({ a: 'yes' }); await expect(get(`${S}/students`)).rejects.toThrow(/offline/);
  });
  it(`keeps a register when the connection is ${bad}, and sends it once under the same key`, async () => {
    mode = bad; expect(await writeOrQueue('PUT', `${S}/attendance/register`, { marks: 1 }, 'Register')).toEqual({ queued: true }); expect(await store.queued('u1')).toHaveLength(1);
    mode = 'ok'; await flush(); await vi.waitFor(async () => expect(await store.queued('u1')).toHaveLength(0)); expect(got.length).toBeGreaterThan(1); expect(new Set(got.map((g) => g.key)).size).toBe(1); expect(got.at(-1)!.body).toBe('{"marks":1}');
  });
}
