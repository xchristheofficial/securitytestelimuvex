import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as store from '../src/lib/offline.ts';

const S = '/api/v1/schools/11111111-1111-4111-8111-111111111111', REG = `${S}/attendance/register?class_id=22222222-2222-4222-8222-222222222222`;
const onDisk = () => new Promise<string>((ok) => { const r = indexedDB.open('elimuvex', 1); r.onsuccess = () => { const out: unknown[] = [], t = r.result.transaction(['cache', 'queue']); for (const s of ['cache', 'queue']) { const g = t.objectStore(s).getAll(); g.onsuccess = () => out.push(...g.result); } t.oncomplete = () => { r.result.close(); ok(out.map((x: any) => [x.data, x.body?.data].filter(Boolean).map((b: ArrayBuffer) => new TextDecoder('latin1').decode(b)).join() + JSON.stringify(x)).join()); }; }; });
beforeEach(async () => { await store.wipe(); localStorage.clear(); });

describe('what may be saved on a device', () => {
  it('is a short list that leaves out money, health, safeguarding, messages and staff records', () => {
    for (const ok of ['/api/v1/auth/me', S, `${S}/home`, REG, `${S}/timetable?class_id=x`, `${S}/courses/22222222-2222-4222-8222-222222222222`]) expect(store.cacheable(ok), ok).toBe(true);
    for (const no of ['students', 'students/22222222-2222-4222-8222-222222222222/health', 'concerns', 'conversations', 'invoices', 'finance/summary', 'staff', 'audit', 'exams', 'export', 'vision/events', 'homework', 'files/22222222-2222-4222-8222-222222222222']) expect(store.cacheable(`${S}/${no}`), no).toBe(false);
  });
  it('is encrypted, and belongs to one person', async () => {
    await store.keep('u1', REG, { students: ['Amina Mwangi'] });
    expect(await onDisk()).not.toContain('Amina');
    expect((await store.recall<any>('u1', REG))?.data.students).toEqual(['Amina Mwangi']); expect(await store.recall('u2', REG)).toBeNull();
  });
  it('drops balances from the home page', async () => {
    await store.keep('u1', `${S}/home`, { finance: { billed: 1 }, students: [{ id: 'a', balance_minor: 5 }], notices: [] });
    expect((await store.recall<any>('u1', `${S}/home`))?.data).toEqual({ students: [{ id: 'a' }], notices: [] });
  });
  it('expires after three days', async () => {
    await store.keep('u1', REG, { a: 1 }); const now = Date.now(), t = vi.spyOn(Date, 'now');
    t.mockReturnValue(now + 71 * 3_600_000); expect(await store.recall('u1', REG)).not.toBeNull();
    t.mockReturnValue(now + 73 * 3_600_000); expect(await store.recall('u1', REG)).toBeNull(); t.mockRestore(); expect(await store.recall('u1', REG)).toBeNull();
  });
  it('is not saved when the answer arrives after signing out', async () => {
    const since = store.session(); await store.wipe(); await store.keep('u1', REG, { a: 1 }, since); expect(await store.recall('u1', REG)).toBeNull();
    const late = store.keep('u1', REG, { a: 1 }); await store.wipe(); await late; expect(await store.recall('u1', REG)).toBeNull();
  });
});
describe('unsent work', () => {
  const item = (id: string, user: string, at: number) => ({ id, user, method: 'PUT', url: REG, label: '7 Acacia register', at, body: { marks: [{ note: 'SECRET-NOTE' }] } });
  it('is encrypted, kept in order, and shown only to its author', async () => {
    await store.enqueue(item('b', 'u1', 2)); await store.enqueue(item('a', 'u1', 1)); await store.enqueue(item('c', 'u2', 3));
    expect((await store.queued('u1')).map((q) => q.id)).toEqual(['a', 'b']); expect(await onDisk()).not.toContain('SECRET-NOTE');
    expect(await store.queuedBody('a')).toEqual({ marks: [{ note: 'SECRET-NOTE' }] });
    await store.markFailed('a', 'Refused'); expect((await store.queued('u1'))[0].error).toBe('Refused'); await store.dequeue('a'); expect(await store.queued('u1')).toHaveLength(1);
  });
  it('survives the same person signing in again, and is erased for anyone else', async () => {
    await store.claimFor('u1'); await store.enqueue(item('a', 'u1', 1)); await store.claimFor('u1'); expect(await store.queued('u1')).toHaveLength(1);
    await store.claimFor('u2'); expect(await store.queued('u1')).toHaveLength(0);
  });
});
