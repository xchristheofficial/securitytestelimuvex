import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.ts';
import { withContext } from '../src/db.ts';
import { routeRegistry } from '../src/http.ts';
import { makeSchool, type School } from './fixture.ts';

let a: School, b: School;
const owner = new pg.Client({ connectionString: config.ownerDatabaseUrl }), app = new pg.Client({ connectionString: config.databaseUrl }), auth = new pg.Client({ connectionString: config.authDatabaseUrl });
beforeAll(async () => { [a, b] = [await makeSchool(), await makeSchool()]; await Promise.all([owner.connect(), app.connect(), auth.connect()]); });
afterAll(() => Promise.all([owner.end(), app.end(), auth.end()]));
const TABLES = `from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and n.nspname in ('public', 'vision', 'biometric', 'identity')`;

describe('database structure', () => {
  it('forces row-level security on every table except the migration ledger', async () => {
    const { rows } = await owner.query(`select n.nspname || '.' || c.relname as t ${TABLES} and not (c.relrowsecurity and c.relforcerowsecurity)`);
    expect(rows.map((r) => r.t)).toEqual(['public.schema_migrations']);
  });
  it('gives every table with a school_id a tenant policy that checks reads and writes', async () => {
    const { rows } = await owner.query(`select n.nspname || '.' || c.relname as t ${TABLES} and exists (select 1 from pg_attribute where attrelid = c.oid and attname = 'school_id')
      and not exists (select 1 from pg_policies p where p.schemaname = n.nspname and p.tablename = c.relname and p.policyname = 'tenant_isolation' and p.cmd = 'ALL' and p.qual like '%school_id = %school_id()%' and p.with_check like '%school_id = %school_id()%')`);
    expect(rows).toEqual([]);
  });
  it('carries school_id through every foreign key between tenant tables', async () => {
    const { rows } = await owner.query(`select f.conrelid::regclass || ' → ' || f.confrelid::regclass as fk from pg_constraint f where f.contype = 'f'
      and exists (select 1 from pg_attribute where attrelid = f.conrelid and attname = 'school_id') and exists (select 1 from pg_attribute where attrelid = f.confrelid and attname = 'school_id')
      and not exists (select 1 from unnest(f.conkey, f.confkey) k(s, t) join pg_attribute x on x.attrelid = f.conrelid and x.attnum = k.s and x.attname = 'school_id' join pg_attribute y on y.attrelid = f.confrelid and y.attnum = k.t and y.attname = 'school_id')`);
    expect(rows).toEqual([]);
  });
  it('backs every reference column in a tenant table with a foreign key', async () => {
    const { rows } = await owner.query(`select n.nspname || '.' || c.relname || '.' || a.attname as col from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.atttypid = 'uuid'::regtype and a.attname like '%\\_id'
      where c.relkind = 'r' and n.nspname in ('public', 'vision', 'biometric') and not exists (select 1 from pg_constraint f where f.contype = 'f' and f.conrelid = c.oid and a.attnum = any(f.conkey)) order by 1`);
    // Deliberate exceptions: the audit trail outlives what it describes, and these two point at one of several tables.
    expect(rows.map((r) => r.col)).toEqual(['public.audit_log.actor_id', 'public.files.scope_id', 'public.invitations.link_id', 'public.schools.logo_file_id']);
  });
  it('runs as roles that cannot bypass row-level security', async () => {
    const { rows } = await owner.query(`select rolname from pg_roles where rolname like 'elimuvex%' and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb)`);
    expect(rows).toEqual([]);
  });
});

describe('direct SQL as the application role', () => {
  it('returns nothing when no school is selected', async () => {
    for (const t of ['students', 'invoices', 'messages', 'schools', 'memberships', 'vision.gate_events']) expect((await app.query(`select count(*)::int n from ${t}`)).rows[0].n, t).toBe(0);
  });
  it('sees only the selected school, whatever the WHERE clause asks for', async () => {
    const rows = await withContext({ schoolId: a.owner.schoolId }, (tx) => tx.q('select distinct school_id from students where school_id = $1 or true', [b.owner.schoolId]));
    expect(rows).toEqual([{ school_id: a.owner.schoolId }]);
  });
  it('refuses to write a row for another school', async () => {
    await expect(withContext({ schoolId: a.owner.schoolId }, (tx) => tx.q(`insert into subjects (school_id, name, code) values ($1, 'X', 'X')`, [b.owner.schoolId]))).rejects.toMatchObject({ code: '42501' });
    await expect(withContext({ schoolId: a.owner.schoolId }, (tx) => tx.q('update students set school_id = $1', [b.owner.schoolId]))).rejects.toBeTruthy();
  });
  it('refuses to link to a record in another school', async () => {
    await expect(withContext({ schoolId: a.owner.schoolId }, (tx) => tx.q('update students set class_id = $1 where id = $2', [b.c1.id, a.s1.id]))).rejects.toMatchObject({ code: '23503' });
  });
  it('cannot read credentials or sessions, and the sign-in role cannot read school records', async () => {
    await expect(app.query('select password_hash from identity.users')).rejects.toMatchObject({ code: '42501' });
    await expect(app.query('select * from identity.sessions')).rejects.toMatchObject({ code: '42501' });
    for (const t of ['students', 'student_health', 'safeguarding_concerns', 'payments', 'audit_log']) await expect(auth.query(`select * from ${t}`), t).rejects.toMatchObject({ code: '42501' });
  });
  it('cannot change or erase the audit log, even as schema owner', async () => {
    await expect(withContext({ schoolId: a.owner.schoolId }, (tx) => tx.q('delete from audit_log'))).rejects.toMatchObject({ code: '42501' });
    await expect(owner.query('truncate audit_log')).rejects.toMatchObject({ code: '42501' });
  });
  it('hides health and safeguarding rows without the permission, inside the right school', async () => {
    await a.owner.put(`/students/${a.s1.id}/health`, { allergies: 'Peanuts' });
    await a.teacher.post('/concerns', { category: 'other', narrative: 'Something seen at the gate' });
    const read = (permissions: string[]) => withContext({ schoolId: a.owner.schoolId, permissions }, async (tx) => [(await tx.q('select * from student_health')).length, (await tx.q('select * from safeguarding_concerns')).length]);
    expect(await read(['students.read_all'])).toEqual([0, 0]);
    expect(await read(['health.read', 'safeguarding.manage'])).toEqual([1, 1]);
  });
});

describe('the API', () => {
  it('declares an access rule on every school route', () => { expect(routeRegistry.length).toBeGreaterThan(150); for (const r of routeRegistry) expect(r.perm, `${r.method} ${r.url}`).toBeTruthy(); });
  it('answers 404 for another school on every single route', async () => {
    const wrong: string[] = [];
    for (const r of routeRegistry) {
      const url = r.url.replace(':schoolId', b.owner.schoolId).replace(/:\w+/g, b.s1.id);
      const res = await a.owner.raw(r.method, url, r.method === 'GET' || r.method === 'DELETE' ? undefined : {});
      if (res.statusCode !== 404) wrong.push(`${r.method} ${r.url} → ${res.statusCode}`);
    }
    expect(wrong).toEqual([]);
  });
  it('answers 401 on every school route without a session', async () => {
    const wrong: string[] = [];
    for (const r of routeRegistry) { const res = await a.owner.app.inject({ method: r.method as any, url: r.url.replace(/:\w+/g, a.s1.id), headers: { 'x-evx': '1' }, ...(r.method === 'GET' ? {} : { payload: {} }) }); if (res.statusCode !== 401) wrong.push(`${r.method} ${r.url} → ${res.statusCode}`); }
    expect(wrong).toEqual([]);
  });
  it('does not find another school’s records through its own address', async () => {
    const bInvoice = await (async () => { const fee = await b.owner.post('/fee-items', { name: 'Tuition', amount_minor: 100000 }); await b.owner.post('/invoices/run', { class_ids: [b.c1.id], fee_item_ids: [fee.id], due_on: b.term.ends_on }); return (await b.owner.get('/invoices')).items[0]; })();
    for (const path of [`/students/${b.s1.id}`, `/staff/${b.t1.id}`, `/courses/${b.course.id}`, `/invoices/${bInvoice.id}`, `/students/${b.s1.id}/attendance`, `/students/${b.s1.id}/health`]) expect(await a.owner.status('GET', path), path).toBe(404);
    expect(await a.owner.status('POST', '/payments', { invoice_id: bInvoice.id, amount_minor: 1, method: 'cash', paid_on: a.year.starts_on })).toBe(404);
    expect(await a.owner.status('PUT', `/students/${b.s1.id}`, { first_name: 'X', last_name: 'Y' })).toBe(404);
    expect(await a.owner.status('POST', '/courses', { class_id: b.c1.id, subject_id: a.maths.id })).toBe(422);
  });
  it('exports only its own school', async () => {
    const text = JSON.stringify(await a.owner.get('/export'));
    expect(text).toContain(a.s1.id); expect(text).not.toContain(b.owner.schoolId); expect(text).not.toContain(b.s1.id); expect(text).not.toContain('password_hash');
  });
  it('lets one person belong to two schools with separate access in each', async () => {
    const role = (await b.owner.get('/roles')).find((r: any) => r.key === 'librarian').id;
    const inv = await b.owner.post('/invitations', { email: `teacher-${a.k}@example.org`, full_name: 'Tom', role_ids: [role] });
    const token = inv.path.split('/').pop();
    expect((await a.teacher.raw('POST', `/api/v1/auth/invitations/${token}/accept`, { password: 'not the right one!!' })).statusCode).toBe(401);
    await a.teacher.call('POST', `/api/v1/auth/invitations/${token}/accept`, { password: 'correct horse battery staple' });
    const me = await a.teacher.call('GET', '/api/v1/auth/me');
    expect(me.schools.map((s: any) => s.roles)).toEqual(expect.arrayContaining([['Teacher'], ['Librarian']]));
    a.teacher.as(b.owner.schoolId);
    expect(await a.teacher.status('GET', '/library/loans')).toBe(200);
    expect(await a.teacher.status('GET', `/courses/${b.course.id}/gradebook`)).toBe(403);
    a.teacher.as(a.owner.schoolId);
    expect(await a.teacher.status('POST', '/library/books', { title: 'x', author: 'y' })).toBe(403);
    // the member list of one school must not reveal membership of the other
    expect(JSON.stringify(await b.owner.get('/members'))).not.toContain(a.owner.schoolId);
    expect((await a.owner.get('/members')).items.every((m: any) => !m.roles.some((r: any) => r.name === 'Librarian'))).toBe(true);
  });
});
