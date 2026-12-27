import { beforeAll, describe, expect, it } from 'vitest';
import { Client, PASSWORD, join } from '../src/client.ts';
import { totp } from '../src/crypto.ts';
import { getApp, makeSchool, type School } from './fixture.ts';

let s: School;
beforeAll(async () => { s = await makeSchool(); });

describe('sessions', () => {
  it('uses an HttpOnly cookie on the web and requires the CSRF header', async () => {
    const app = await getApp();
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', headers: { 'x-evx': '1' }, payload: { identifier: `owner-${s.k}@example.org`, password: PASSWORD } });
    expect(login.json().token).toBeUndefined();
    const set = String(login.headers['set-cookie']);
    expect(set).toMatch(/HttpOnly/); expect(set).toMatch(/SameSite=Lax/i);
    const cookie = set.split(';')[0], url = `/api/v1/schools/${s.owner.schoolId}/subjects`;
    expect((await app.inject({ url, headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url, headers: { cookie }, payload: { name: 'Art', code: 'ART' } })).json().error.code).toBe('csrf');
    expect((await app.inject({ method: 'POST', url, headers: { cookie, 'x-evx': '1' }, payload: { name: 'Art', code: 'ART' } })).statusCode).toBe(200);
    // a cookie token must not work as a bearer token
    expect((await app.inject({ url, headers: { authorization: `Bearer ${cookie.split('=')[1]}` } })).statusCode).toBe(401);
  });
  it('gives cross-origin callers no credentials, and unknown origins no access', async () => {
    const app = await getApp();
    const ok = await app.inject({ method: 'OPTIONS', url: '/api/v1/auth/me', headers: { origin: 'capacitor://localhost', 'access-control-request-method': 'GET' } });
    expect(ok.headers['access-control-allow-origin']).toBe('capacitor://localhost'); expect(ok.headers['access-control-allow-credentials']).toBeUndefined();
    expect((await app.inject({ method: 'OPTIONS', url: '/api/v1/auth/me', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } })).headers['access-control-allow-origin']).toBeUndefined();
  });
  it('stops working after sign-out, and when a device is signed out remotely', async () => {
    const one = await new Client(await getApp()).login(`owner-${s.k}@example.org`, PASSWORD), two = await new Client(await getApp()).login(`owner-${s.k}@example.org`, PASSWORD);
    const mine = (await two.call('GET', '/api/v1/auth/sessions')).find((x: any) => x.current);
    await one.call('DELETE', `/api/v1/auth/sessions/${mine.id}`);
    expect((await two.raw('GET', '/api/v1/auth/me')).statusCode).toBe(401);
    await one.call('POST', '/api/v1/auth/logout');
    expect((await one.raw('GET', '/api/v1/auth/me')).statusCode).toBe(401);
  });
  it('gives the same answer for a wrong password and an unknown account, and locks after ten failures', async () => {
    const app = await getApp(), c = new Client(app), email = `parent-${s.k}@example.org`;
    const wrong = await c.raw('POST', '/api/v1/auth/login', { identifier: email, password: 'nope' }), nobody = await c.raw('POST', '/api/v1/auth/login', { identifier: 'nobody@example.org', password: 'nope' });
    expect([wrong.statusCode, wrong.json().error]).toEqual([nobody.statusCode, nobody.json().error]);
    for (let i = 0; i < 9; i++) await c.raw('POST', '/api/v1/auth/login', { identifier: email, password: 'nope' });
    expect((await c.raw('POST', '/api/v1/auth/login', { identifier: email, password: PASSWORD })).json().error.code).toBe('locked');
  });
  it('makes a student with a temporary password choose their own first', async () => {
    const { username, temporary_password } = await s.owner.post(`/students/${s.s3.id}/login`);
    const c = await new Client(await getApp()).login(username, temporary_password); c.schoolId = s.owner.schoolId;
    expect((await c.raw('GET', `/api/v1/schools/${c.schoolId}/home`)).json().error.code).toBe('password_change_required');
  });
});

describe('two-step sign-in', () => {
  it('needs a fresh code, refuses replay, and accepts a recovery code once', async () => {
    const c = await new Client(await getApp()).login(`other-${s.k}@example.org`, PASSWORD);
    const { secret } = await c.call('POST', '/api/v1/auth/mfa/setup');
    const step = Math.floor(Date.now() / 30_000);
    const { recovery_codes } = await c.call('POST', '/api/v1/auth/mfa/enable', { code: totp(secret, step) });
    const login = (code?: string) => new Client(c.app).raw('POST', '/api/v1/auth/login', { identifier: `other-${s.k}@example.org`, password: PASSWORD, code });
    expect((await login()).json().error.code).toBe('code_required');
    expect((await login(totp(secret, step))).json().error.code).toBe('bad_code');  // already used to enable
    expect((await login(totp(secret, step + 1))).statusCode).toBe(200);
    expect((await login(recovery_codes[0])).statusCode).toBe(200);
    expect((await login(recovery_codes[0])).statusCode).toBe(401);
  });
  it('can be required for staff without affecting parents', async () => {
    const o = await makeSchool();
    expect(await o.owner.status('PATCH', '', { require_staff_mfa: true })).toBe(409);
    const { secret } = await o.owner.call('POST', '/api/v1/auth/mfa/setup');
    await o.owner.call('POST', '/api/v1/auth/mfa/enable', { code: totp(secret, Math.floor(Date.now() / 30_000)) });
    await o.owner.patch('', { require_staff_mfa: true });
    expect((await o.teacher.raw('GET', `/api/v1/schools/${o.owner.schoolId}/home`)).json().error.code).toBe('mfa_required');
    expect(await o.parent.status('GET', '/home')).toBe(200);
  });
});

describe('least privilege', () => {
  it('does not let an administrator raise anyone, including themselves, above their own access', async () => {
    const admin = await join(s.owner, { email: `admin-${s.k}@example.org`, name: 'Ada Admin', role: 'administrator' });
    const roles = await s.owner.get('/roles'), id = (k: string) => roles.find((r: any) => r.key === k).id;
    const members = (await s.owner.get('/members')).items, me = members.find((m: any) => m.full_name === 'Ada Admin'), boss = members.find((m: any) => m.full_name === 'Olive Owner');
    expect(await admin.status('PATCH', `/members/${me.id}`, { role_ids: [id('owner')] })).toBe(403);
    expect(await admin.status('POST', '/invitations', { email: 'x@example.org', full_name: 'X', role_ids: [id('safeguarding_lead')] })).toBe(403);
    expect(await admin.status('PATCH', `/members/${boss.id}`, { status: 'suspended' })).toBe(403);
    expect(await admin.status('POST', '/roles', { name: 'Super', permissions: ['finance.write'] })).toBe(403);
    expect(await s.owner.status('PATCH', `/members/${boss.id}`, { role_ids: [id('teacher')] })).toBe(409);  // last owner
  });
  it('ends access at once when a member is suspended', async () => {
    const lib = await join(s.owner, { email: `lib-${s.k}@example.org`, name: 'Lee Library', role: 'librarian' });
    expect(await lib.status('GET', '/home')).toBe(200);
    const m = (await s.owner.get('/members?q=Lee')).items[0];
    await s.owner.patch(`/members/${m.id}`, { status: 'suspended' });
    expect(await lib.status('GET', '/home')).toBe(404);
  });
  it('uses an invitation once and refuses a cancelled one', async () => {
    const roles = await s.owner.get('/roles'), body = { email: `new-${s.k}@example.org`, full_name: 'New', role_ids: [roles.find((r: any) => r.key === 'reception').id] };
    const first = await s.owner.post('/invitations', body), second = await s.owner.post('/invitations', body);
    const accept = (i: any, password = PASSWORD) => new Client(s.owner.app).raw('POST', `/api/v1/auth/invitations/${i.path.split('/').pop()}/accept`, { password });
    expect((await accept(first)).statusCode).toBe(404);
    expect((await accept(second, 'short')).statusCode).toBe(422);
    expect((await accept(second)).statusCode).toBe(200);
    expect((await accept(second)).statusCode).toBe(404);
  });
  it('will not let a school reset an account that belongs to the person', async () => {
    const x = await makeSchool();
    await x.owner.call('GET', '/api/v1/auth/me');
    const st = await x.owner.post('/students', { first_name: 'Dee', last_name: 'Own' });
    await join(x.owner, { email: `dee-${x.k}@example.org`, name: 'Dee Own', role: 'student', link: { type: 'student', id: st.id } });
    expect(await x.owner.status('POST', `/students/${st.id}/login`)).toBe(409);
  });
});
