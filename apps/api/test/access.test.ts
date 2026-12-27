import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { join } from '../src/client.ts';
import { makeSchool, type School } from './fixture.ts';

let s: School, today: string;
beforeAll(async () => { s = await makeSchool(); today = (await s.owner.get('')).today; });

describe('students and parents see only what is theirs', () => {
  it('limits the student list', async () => {
    const names = async (c: any) => (await c.get('/students?status=all')).items.map((x: any) => x.first_name);
    expect(await names(s.owner)).toEqual(expect.arrayContaining(['Amina', 'Brian', 'Chloe']));
    expect((await names(s.teacher)).sort()).toEqual(['Amina', 'Brian']);
    expect(await names(s.parent)).toEqual(['Amina']); expect(await names(s.student)).toEqual(['Amina']); expect(await names(s.student2)).toEqual(['Brian']);
  });
  it('refuses direct links to other children', async () => {
    for (const c of [s.parent, s.student]) for (const p of ['', '/attendance', '/health']) expect([403, 404]).toContain(await c.status('GET', `/students/${s.s2.id}${p}`));
    expect(await s.teacher.status('GET', `/students/${s.s3.id}`)).toBe(404);
  });
  it('shows guardian contacts to the class teacher and family only', async () => {
    expect((await s.teacher.get(`/students/${s.s1.id}`)).guardians).toHaveLength(1);
    const sub = await s.owner.post('/staff', { full_name: 'Sam Subject', job_title: 'Teacher' });
    const eng = await s.owner.post('/subjects', { name: 'English', code: 'ENG' });
    await s.owner.post('/courses', { class_id: s.c1.id, subject_id: eng.id, teacher_id: sub.id });
    const sam = await join(s.owner, { email: `sam-${s.k}@example.org`, name: 'Sam Subject', role: 'teacher', link: { type: 'staff', id: sub.id } });
    const seen = await sam.get(`/students/${s.s1.id}`);
    expect(seen.guardians).toEqual([]); expect(seen.date_of_birth).toBeUndefined();
    expect(await sam.status('POST', `/courses/${s.course.id}/lessons`, { title: 'Not mine' })).toBe(403);
  });
  it('lets the office look a student up without opening their school record', async () => {
    const exam = await s.owner.post('/exams', { name: 'Record test', term_id: s.term.id }), file = await s.owner.status('GET', `/files?scope=student&scope_id=${s.s1.id}`);
    expect(file).toBe(200);
    for (const role of ['librarian', 'bursar', 'reception', 'transport', 'nurse']) {
      const c = await join(s.owner, { email: `rec-${role.slice(0, 4)}-${s.k}@example.org`, name: 'Rita Record', role });
      const seen = await c.get(`/students/${s.s1.id}`); expect(seen.sees_record, role).toBe(false); expect(seen.guardians, role).toHaveLength(1);
      expect(await c.status('GET', `/students/${s.s1.id}/attendance`), role).toBe(404);
      expect(await c.status('GET', `/exams/${exam.id}/report/${s.s1.id}`), role).toBe(404);
      expect(await c.status('GET', `/files?scope=student&scope_id=${s.s1.id}`), role).toBe(404);
      expect((await c.get(`/behaviour?student_id=${s.s1.id}`)).total, role).toBe(0);
    }
    for (const role of ['principal', 'administrator', 'safeguarding_lead']) {
      const c = await join(s.owner, { email: `rec-${role.slice(0, 4)}-${s.k}@example.org`, name: 'Rita Record', role });
      expect((await c.get(`/students/${s.s1.id}`)).sees_record, role).toBe(true); expect(await c.status('GET', `/students/${s.s1.id}/attendance`), role).toBe(200);
      expect(await c.status('GET', `/files?scope=student&scope_id=${s.s1.id}`), role).toBe(200);
    }
    expect((await s.teacher.get(`/students/${s.s1.id}`)).sees_record).toBe(true); expect(await s.teacher.status('GET', `/students/${s.s1.id}/attendance`)).toBe(200);
  });
  it('blocks management routes', async () => {
    for (const c of [s.parent, s.student]) for (const p of ['/members', '/roles', '/audit', '/export', '/staff', '/finance/summary', '/fee-items', '/applications', '/visitors', '/concerns', '/vision', '/attendance/day?on_date=' + today]) expect(await c.status('GET', p), p).toBe(403);
    for (const p of ['/members', '/audit', '/export', '/staff', '/finance/summary', '/concerns', `/students/${s.s1.id}/health`]) expect(await s.teacher.status('GET', p), p).toBe(403);
  });
});

describe('messaging rules protect students', () => {
  it('lets students write only to staff who teach them', async () => {
    const names = (await s.student.get('/contacts')).map((x: any) => x.full_name);
    expect(names).toContain('Tom Teacher'); expect(names).not.toContain('Uma Other'); expect(names).not.toContain('Brian Pupil'); expect(names).not.toContain('Pat Parent');
    const brian = (await s.owner.get('/contacts?q=Brian'))[0].user_id;
    expect(await s.student.status('POST', '/conversations', { subject: 'hi', recipient_ids: [brian], body: 'hi' })).toBe(403);
    expect(await s.parent.status('POST', '/conversations', { subject: 'hi', recipient_ids: [brian], body: 'hi' })).toBe(403);
  });
  it('keeps conversations private, but lets the safeguarding lead review those with students, on the record', async () => {
    const tom = (await s.student.get('/contacts?q=Tom'))[0].user_id;
    const c = await s.student.post('/conversations', { subject: 'Homework', recipient_ids: [tom], body: 'I am stuck on question 3' });
    expect((await s.teacher.get('/conversations'))[0]).toMatchObject({ subject: 'Homework', unread: true });
    await s.teacher.post(`/conversations/${c.id}/messages`, { body: 'Try drawing it.' });
    expect((await s.student.get(`/conversations/${c.id}`)).messages).toHaveLength(2);
    expect(await s.other.status('GET', `/conversations/${c.id}`)).toBe(404);
    const lead = await join(s.owner, { email: `dsl-${s.k}@example.org`, name: 'Dana Lead', role: 'safeguarding_lead' });
    expect((await lead.get('/conversations/oversight')).map((x: any) => x.id)).toContain(c.id);
    expect((await lead.get(`/conversations/${c.id}`)).member).toBe(false);
    expect((await s.owner.get('/audit?entity=conversations')).items.some((a: any) => a.action === 'oversight_view' && a.actor === 'Dana Lead')).toBe(true);
    expect(await lead.status('POST', `/conversations/${c.id}/messages`, { body: 'x' })).toBe(404);
  });
});

describe('the audit log', () => {
  it('answers who opened one child’s health record', async () => {
    const nurse = await join(s.owner, { email: `nina-${s.k}@example.org`, name: 'Nina Nurse', role: 'nurse' }); await nurse.get(`/students/${s.s3.id}/health`);
    const seen = (await s.owner.get('/audit?q=Chloe%20Pupil&entity=student_health')).items;
    expect(seen).toMatchObject([{ action: 'view', actor: 'Nina Nurse', about: 'Chloe Pupil' }]);
    expect((await s.owner.get('/audit?q=Brian%20Pupil&entity=student_health')).total).toBe(0);
  });
});

describe('removing a course', () => {
  it('is refused once the class has talked in it', async () => {
    const subject = await s.owner.post('/subjects', { name: 'Drama', code: 'DRA' }), course = await s.owner.post('/courses', { class_id: s.c1.id, subject_id: subject.id, teacher_id: s.t1.id });
    const unused = await s.owner.post('/courses', { class_id: s.c2.id, subject_id: subject.id, teacher_id: s.t1.id });
    expect(await s.owner.status('DELETE', `/courses/${unused.id}`)).toBeLessThan(300);
    const post = await s.teacher.post(`/courses/${course.id}/posts`, { body: 'Bring your scripts' });
    expect(await s.owner.status('DELETE', `/courses/${course.id}`)).toBe(409);
    await s.teacher.del(`/courses/${course.id}/posts/${post.id}`); // hidden from the class, but the school keeps what was said
    expect(await s.owner.status('DELETE', `/courses/${course.id}`)).toBe(409);
  });
});

describe('safeguarding', () => {
  it('takes a concern from anyone, encrypts it, and shows it only to the lead', async () => {
    const r = await s.student.post('/concerns', { category: 'bullying', urgency: 'urgent', narrative: 'NARRATIVE-MARKER at lunch' });
    expect(r.reference).toMatch(/^SG-/);
    expect(await s.student.status('GET', '/concerns')).toBe(403); expect(await s.teacher.status('GET', '/concerns')).toBe(403);
    const cases = await s.owner.get('/concerns'), one = cases.find((c: any) => c.reference === r.reference);
    expect(JSON.stringify(cases)).not.toContain('NARRATIVE-MARKER');
    expect((await s.owner.get(`/concerns/${one.id}`)).narrative).toContain('NARRATIVE-MARKER');
    const raw = JSON.stringify(await s.owner.get('/export')); expect(raw).toContain(one.id); expect(raw).not.toContain('NARRATIVE-MARKER');
    expect(await s.owner.status('POST', `/concerns/${one.id}/actions`, { status: 'closed' })).toBe(422);
    await s.owner.post(`/concerns/${one.id}/actions`, { status: 'closed', note: 'Resolved with both families' });
    expect((await s.owner.get(`/concerns/${one.id}`)).actions[0]).toMatchObject({ new_status: 'closed', note: 'Resolved with both families' });
    // the principal reads the audit log but not safeguarding: the case must not show there either
    const head = await join(s.owner, { email: `head-${s.k}@example.org`, name: 'Hana Head', role: 'principal' });
    expect(JSON.stringify((await head.get('/audit?size=200')).items)).not.toMatch(/safeguarding|concern/);
  });
});

describe('the wire', () => {
  it('compresses large answers for browsers that ask, and never lets school data be cached', async () => {
    for (const encoding of ['br', 'gzip']) {
      const r = await s.owner.raw('GET', `/api/v1/schools/${s.owner.schoolId}/roles`, undefined, { 'accept-encoding': encoding });
      expect(r.statusCode).toBe(200); expect(r.headers['content-encoding']).toBe(encoding); expect(r.headers['cache-control']).toBe('no-store');
      const plain = encoding === 'br' ? brotliDecompressSync(r.rawPayload) : gunzipSync(r.rawPayload);
      expect(JSON.parse(plain.toString()).length).toBeGreaterThan(10);
    }
  });
});
