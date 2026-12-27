import { beforeAll, describe, expect, it } from 'vitest';
import { join } from '../src/client.ts';
import { withContext } from '../src/db.ts';
import { makeSchool, type School } from './fixture.ts';

let s: School, today: string;
beforeAll(async () => { s = await makeSchool(); today = (await s.owner.get('')).today; });
const plus = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const issue = async (c: any, method: string, path: string, body?: any) => { const r = await c.raw(method, `/api/v1/schools/${c.schoolId}${path}`, body); return [r.statusCode, r.json().error?.message]; };

describe('timetable', () => {
  it('refuses clashes of class, teacher and room', async () => {
    const p1 = await s.owner.post('/periods', { name: 'P1', starts_at: '08:00', ends_at: '08:40' }), overlap = await s.owner.post('/periods', { name: 'P1b', starts_at: '08:20', ends_at: '09:00' }), brk = await s.owner.post('/periods', { name: 'Break', starts_at: '10:00', ends_at: '10:20', is_break: true });
    await s.owner.post('/timetable', { course_id: s.course.id, period_id: p1.id, weekday: 1 });
    expect((await issue(s.owner, 'POST', '/timetable', { course_id: s.course.id, period_id: overlap.id, weekday: 1 }))[1]).toMatch(/class already/);
    expect((await issue(s.owner, 'POST', '/timetable', { course_id: s.course2.id, period_id: p1.id, weekday: 1, room: 'r1' }))[1]).toMatch(/Room/);
    await s.owner.put(`/courses/${s.course2.id}`, { teacher_id: s.t1.id });
    expect((await issue(s.owner, 'POST', '/timetable', { course_id: s.course2.id, period_id: p1.id, weekday: 1 }))[1]).toMatch(/teacher is already/);
    await s.owner.put(`/courses/${s.course2.id}`, { teacher_id: s.t2.id });
    expect((await issue(s.owner, 'POST', '/timetable', { course_id: s.course.id, period_id: brk.id, weekday: 1 }))[0]).toBe(422);
    expect(await s.student.get('/timetable?mine=true')).toHaveLength(1); expect(await s.other.get('/timetable?mine=true')).toHaveLength(0);
  });
});

describe('attendance', () => {
  it('saves once for a retried offline request, tells parents once, and keeps to own classes', async () => {
    const body = { class_id: s.c1.id, on_date: today, marks: [{ student_id: s.s1.id, status: 'absent' }, { student_id: s.s2.id, status: 'late', note: 'Bus' }] };
    const key = { 'idempotency-key': 'offline-1' };
    const first = await s.teacher.put('/attendance/register', body, key), again = await s.teacher.put('/attendance/register', body, key);
    expect(again).toEqual(first);
    await s.teacher.put('/attendance/register', body);
    const notes = (await s.parent.get('/notifications')).items.filter((n: any) => /absent/.test(n.title));
    expect(notes).toHaveLength(1);
    expect((await s.teacher.raw('PUT', `/api/v1/schools/${s.owner.schoolId}/attendance/register`, { ...body, on_date: plus(-1) }, key)).statusCode).toBe(422);  // key reused with other content
    expect((await s.parent.get(`/students/${s.s1.id}/attendance`)).totals).toMatchObject({ total: 1, absent: 1 });
    expect(await s.other.status('PUT', '/attendance/register', body)).toBe(403);
    expect(await s.teacher.status('PUT', '/attendance/register', { ...body, on_date: plus(1) })).toBe(422);
    expect(await s.teacher.status('PUT', '/attendance/register', { ...body, on_date: plus(-20) })).toBe(403);
    expect(await s.owner.status('PUT', '/attendance/register', { ...body, on_date: plus(-20) })).toBe(200);
    expect(await s.teacher.status('PUT', '/attendance/register', { ...body, marks: [{ student_id: s.s3.id, status: 'present' }] })).toBe(422);
  });
});

describe('learning', () => {
  it('runs a lesson and assignment from draft to marked, with files', async () => {
    const lesson = await s.teacher.post(`/courses/${s.course.id}/lessons`, { title: 'Fractions', body: '# Halves' });
    expect(await s.student.status('GET', `/lessons/${lesson.id}`)).toBe(404);  // draft
    await s.teacher.put(`/lessons/${lesson.id}`, { title: 'Fractions', body: '# Halves', status: 'published' });
    await s.student.put(`/lessons/${lesson.id}/done`, { done: true });
    expect((await s.teacher.get(`/courses/${s.course.id}`)).lessons[0].done_count).toBe(1);
    const a = await s.teacher.post(`/courses/${s.course.id}/assignments`, { title: 'Worksheet', max_points: 20, status: 'published', due_at: new Date(Date.now() - 3_600_000).toISOString() });
    expect(await s.student.status('PUT', `/assignments/${a.id}/work`, { body: '', submit: true })).toBe(422);
    const draft = await s.student.put(`/assignments/${a.id}/work`, { body: 'secret draft' });
    expect((await s.teacher.get(`/assignments/${a.id}`)).submissions.find((x: any) => x.student_id === s.s1.id).body).toBe('');
    // file upload, encrypted at rest, readable by the teacher but not a classmate
    const form = '--b\r\ncontent-disposition: form-data; name="file"; filename="work.txt"\r\ncontent-type: text/plain\r\n\r\nplain file text\r\n--b--\r\n';
    const up = await s.student.raw('POST', `/api/v1/schools/${s.owner.schoolId}/files?scope=submission&scope_id=${draft.id}`, form, { 'content-type': 'multipart/form-data; boundary=b' });
    expect(up.statusCode).toBe(200);
    const url = `/api/v1/schools/${s.owner.schoolId}/files/${up.json().id}/content`;
    expect((await s.teacher.raw('GET', url)).body).toBe('plain file text'); expect((await s.student2.raw('GET', url)).statusCode).toBe(404); expect((await s.other.raw('GET', url)).statusCode).toBe(404);
    const { readFileSync } = await import('node:fs'); const { config } = await import('../src/config.ts');
    expect(readFileSync(`${config.storageDir}/${s.owner.schoolId}/${up.json().id.slice(0, 2)}/${up.json().id}`).includes('plain file text')).toBe(false);
    expect(await s.student.put(`/assignments/${a.id}/work`, { body: 'final', submit: true })).toMatchObject({ is_late: true });
    expect(await s.teacher.status('PUT', `/submissions/${draft.id}/grade`, { points: 21 })).toBe(422);
    expect(await s.other.status('PUT', `/submissions/${draft.id}/grade`, { points: 10 })).toBe(403);
    await s.teacher.put(`/submissions/${draft.id}/grade`, { points: 17, feedback: 'Good' });
    expect(await s.student.status('PUT', `/assignments/${a.id}/work`, { body: 'changed' })).toBe(409);
    expect((await s.parent.get(`/assignments/${a.id}`)).submissions).toHaveLength(1);
    expect((await s.student2.get(`/assignments/${a.id}`)).submissions[0].student_id).toBe(s.s2.id);
  });
  it('marks a quiz, never leaks answers early, and enforces time and attempts', async () => {
    const q = await s.teacher.post(`/courses/${s.course.id}/quizzes`, { title: 'Check-in', duration_minutes: 10 });
    expect(await s.teacher.status('PUT', `/quizzes/${q.id}`, { title: 'Check-in', status: 'published' })).toBe(422);
    const q1 = await s.teacher.post(`/quizzes/${q.id}/questions`, { kind: 'single', prompt: '2+2', options: [{ key: 'A', text: '3' }, { key: 'B', text: '4' }], answer: ['B'], points: 2 });
    const q2 = await s.teacher.post(`/quizzes/${q.id}/questions`, { kind: 'essay', prompt: 'Explain', points: 3 });
    await s.teacher.put(`/quizzes/${q.id}`, { title: 'Check-in', status: 'published', attempts_allowed: 1, duration_minutes: 10 });
    const overview = await s.student.get(`/quizzes/${q.id}`); expect(overview.questions).toBeUndefined();
    const { id } = await s.student.post(`/quizzes/${q.id}/attempts`); expect((await s.student.post(`/quizzes/${q.id}/attempts`)).id).toBe(id);
    expect(JSON.stringify(await s.student.get(`/attempts/${id}`))).not.toContain('"answer"');
    expect(await s.student2.status('GET', `/attempts/${id}`)).toBe(404); expect(await s.student2.status('PUT', `/attempts/${id}/answer`, { question_id: q1.id, response: ['A'] })).toBe(404);
    expect(await s.teacher.status('PUT', `/questions/${q1.id}`, { kind: 'short', prompt: 'x', answer: ['x'] })).toBe(409);  // locked once started
    await s.student.put(`/attempts/${id}/answer`, { question_id: q1.id, response: ['B'] }); await s.student.put(`/attempts/${id}/answer`, { question_id: q2.id, response: ['Because'] });
    expect(await s.student.post(`/attempts/${id}/submit`)).toMatchObject({ status: 'submitted', score: null });
    expect(await s.student.status('POST', `/quizzes/${q.id}/attempts`)).toBe(409);
    expect(await s.teacher.status('PUT', `/attempts/${id}/marks`, { marks: [{ question_id: q2.id, points: 4 }] })).toBe(422);
    expect(await s.teacher.put(`/attempts/${id}/marks`, { marks: [{ question_id: q2.id, points: 2.5 }] })).toMatchObject({ status: 'marked', score: 4.5, max_score: 5 });
    // time running out hands in what was saved
    const late = await s.student2.post(`/quizzes/${q.id}/attempts`); await s.student2.put(`/attempts/${late.id}/answer`, { question_id: q1.id, response: ['B'] });
    await withContext({ schoolId: s.owner.schoolId }, (tx) => tx.q(`update attempts set expires_at = now() - interval '1 minute' where id = $1`, [late.id]));
    expect(await s.student2.status('PUT', `/attempts/${late.id}/answer`, { question_id: q1.id, response: ['A'] })).toBe(409);
    expect(await s.student2.get(`/attempts/${late.id}`)).toMatchObject({ status: 'marked', score: 2, max_score: 5 });
  });
});

describe('exams', () => {
  it('collects marks, ranks fairly, publishes, freezes, and reports to families', async () => {
    const e = await s.owner.post('/exams', { name: 'Mid-term', term_id: s.term.id });
    expect(await s.owner.post(`/exams/${e.id}/papers/generate`, { class_ids: [s.c1.id], max_marks: 50 })).toEqual({ created: 1 });
    const paper = (await s.teacher.get(`/exams/${e.id}`)).papers[0];
    expect(await s.other.status('GET', `/papers/${paper.id}/marks`)).toBe(403);
    expect(await s.teacher.status('PUT', `/papers/${paper.id}/marks`, { marks: [{ student_id: s.s1.id, marks: 51 }] })).toBe(422);
    await s.teacher.put(`/papers/${paper.id}/marks`, { marks: [{ student_id: s.s1.id, marks: 41, remark: 'Strong' }] });
    expect(await s.parent.status('GET', `/exams/${e.id}/report/${s.s1.id}`)).toBe(409);
    expect((await issue(s.owner, 'POST', `/exams/${e.id}/publish`, {}))[1]).toMatch(/1 mark is still missing/);
    await s.teacher.put(`/papers/${paper.id}/marks`, { marks: [{ student_id: s.s2.id, marks: null, is_absent: true }] });
    await s.teacher.put(`/exams/${e.id}/comment`, { student_id: s.s1.id, comment: 'A pleasure to teach' });
    await s.owner.post(`/exams/${e.id}/publish`, {});
    expect(await s.teacher.status('PUT', `/papers/${paper.id}/marks`, { marks: [{ student_id: s.s1.id, marks: 1 }] })).toBe(409);
    await expect(withContext({ schoolId: s.owner.schoolId }, (tx) => tx.q('update exam_marks set marks = 1'))).rejects.toThrow(/published/);  // frozen in the database too
    expect(await s.parent.get(`/exams/${e.id}/report/${s.s1.id}`)).toMatchObject({ mean: 82, position: 1, out_of: 2, grade: { label: 'A' }, comment: { comment: 'A pleasure to teach' } });
    expect(await s.parent.status('GET', `/exams/${e.id}/report/${s.s2.id}`)).toBe(404);
    // moving class later must not change the published report
    await s.owner.post(`/classes/${s.c1.id}/promote`, { to_class_id: s.c2.id, student_ids: [s.s1.id] });
    expect(await s.parent.get(`/exams/${e.id}/report/${s.s1.id}`)).toMatchObject({ mean: 82, position: 1, out_of: 2, student: { class_name: '7A' } });
    await s.owner.post(`/classes/${s.c2.id}/promote`, { to_class_id: s.c1.id, student_ids: [s.s1.id] });
    // nor must a new grading scale
    const bands = await s.owner.get('/grade-bands'), harsh = { bands: [{ label: 'PASS', min_percent: 90, points: 1, descriptor: null }, { label: 'FAIL', min_percent: 0, points: 0, descriptor: null }] };
    await s.owner.put('/grade-bands', harsh);
    expect(await s.parent.get(`/exams/${e.id}/report/${s.s1.id}`)).toMatchObject({ grade: { label: 'A' }, subjects: [{ grade: { label: 'A' } }] });
    await s.owner.post(`/exams/${e.id}/reopen`, { reason: 'Use the new scale' });
    await s.owner.post(`/exams/${e.id}/publish`, {});
    expect((await s.parent.get(`/exams/${e.id}/report/${s.s1.id}`)).grade.label).toBe('FAIL');
    await s.owner.put('/grade-bands', { bands: bands.map((b: any) => ({ label: b.label, min_percent: b.min_percent, points: b.points, descriptor: b.descriptor })) });
    expect((await s.owner.get(`/students/${s.s1.id}`)).history.length).toBe(3);
  });
});

describe('moving students up', () => {
  it('will not overfill a class', async () => {
    const small = await s.owner.post('/classes', { name: 'Small', grade_level_id: s.c1.grade_level_id, academic_year_id: s.c1.academic_year_id, capacity: 1 });
    expect((await issue(s.owner, 'POST', `/classes/${s.c1.id}/promote`, { to_class_id: small.id, student_ids: [s.s1.id, s.s2.id] }))[1]).toMatch(/holds 1/);
    expect((await s.owner.get(`/students/${s.s1.id}`)).class_id).toBe(s.c1.id);
    await s.owner.del(`/classes/${small.id}`);
  });
});

describe('finance', () => {
  it('bills once per term, takes exact payments, and voids instead of deleting', async () => {
    const bursar = await join(s.owner, { email: `bursar-${s.k}@example.org`, name: 'Ben Bursar', role: 'bursar' });
    const fee = await bursar.post('/fee-items', { name: 'Tuition', amount_minor: 1_250_050 }), other = await bursar.post('/fee-items', { name: 'Trip', amount_minor: 20_000 });
    const run = { class_ids: [s.c1.id], fee_item_ids: [fee.id], term_id: s.term.id, due_on: today };
    expect(await bursar.post('/invoices/run', run)).toEqual({ created: 2, skipped: 0, total_minor: 2_500_100 });
    expect(await bursar.post('/invoices/run', run)).toMatchObject({ created: 0, skipped: 2 });
    expect(await bursar.post('/invoices/run', { ...run, fee_item_ids: [fee.id, other.id] })).toMatchObject({ created: 2, total_minor: 40_000 });
    const mine = (await s.parent.get('/invoices')).items; expect(mine).toHaveLength(2); expect(mine.every((i: any) => i.student_id === s.s1.id)).toBe(true);
    const inv = mine.find((i: any) => i.total_minor === 1_250_050);
    const pay = (amount_minor: number, reference?: string) => ({ invoice_id: inv.id, amount_minor, method: reference ? 'mobile_money' : 'cash', reference, paid_on: today });
    expect(await s.parent.status('POST', '/payments', pay(100))).toBe(403);
    expect(await bursar.status('POST', '/payments', pay(1_250_051))).toBe(422);
    const p = await bursar.post('/payments', pay(1_000_000, 'QX12'));
    expect((await issue(bursar, 'POST', '/payments', pay(100, 'qx12')))[1]).toMatch(/already been recorded/);
    // many tills at once cannot overpay the same invoice
    const race = await Promise.all(Array.from({ length: 10 }, () => bursar.status('POST', '/payments', pay(200_000))));
    expect(race.filter((x) => x === 200)).toHaveLength(1);
    // and, without relying on timing luck: a payment waits while another is being recorded on the invoice
    let finished = false, waiting!: Promise<unknown>;
    await withContext({ schoolId: s.owner.schoolId }, async (tx) => {
      await tx.q('select id from invoices where id = $1 for update', [inv.id]);
      waiting = bursar.status('POST', '/payments', pay(900_000)).then((x) => { finished = true; return x; });
      await new Promise((r) => setTimeout(r, 400));
      expect(finished).toBe(false);
    });
    expect(await waiting).toBe(422);
    expect(await s.parent.get(`/invoices/${inv.id}`)).toMatchObject({ paid_minor: 1_200_000, balance_minor: 50_050, state: 'part_paid' });
    expect(await bursar.status('POST', `/payments/${p.id}/void`, { reason: 'x' })).toBe(403);  // separation of duties
    expect(await s.owner.status('POST', `/invoices/${inv.id}/void`, { reason: 'x' })).toBe(409);
    await s.owner.post(`/payments/${p.id}/void`, { reason: 'Bounced' });
    expect(await bursar.get(`/invoices/${inv.id}`)).toMatchObject({ balance_minor: 1_050_050 });
    const e = await bursar.post('/expenses', { category: 'Repairs', description: 'Roof', amount_minor: 5000, spent_on: today });
    expect(await bursar.status('POST', `/expenses/${e.id}/decide`, { decision: 'approved' })).toBe(403);
    expect((await s.owner.post(`/expenses/${e.id}/decide`, { decision: 'approved' })).status).toBe('approved');
    expect(await s.owner.status('PATCH', '', { currency: 'USD' })).toBe(409);
  });
});

describe('people and operations', () => {
  it('takes an online application through to an enrolled student', async () => {
    const slug = (await s.owner.get('')).school.slug, body = { first_name: 'Nia', last_name: 'New', date_of_birth: '2014-01-01', grade_level_id: s.grade.id, guardian_name: 'Gail New', guardian_relationship: 'Aunt', guardian_phone: '+254711000000' };
    const apply = () => s.owner.app.inject({ method: 'POST', url: `/api/v1/public/schools/${slug}/applications`, headers: { 'x-evx': '1' }, payload: body });
    expect((await apply()).statusCode).toBe(403);
    await s.owner.patch('', { admissions_open: true });
    expect((await apply()).json().reference).toMatch(/^APP-/);
    const a = (await s.owner.get('/applications')).items[0];
    expect(await s.owner.status('POST', `/applications/${a.id}/enrol`, { class_id: s.c1.id })).toBe(409);
    await s.owner.patch(`/applications/${a.id}`, { status: 'offered' });
    const st = await s.owner.post(`/applications/${a.id}/enrol`, { class_id: s.c1.id });
    expect((await s.owner.get(`/students/${st.id}`)).guardians[0]).toMatchObject({ full_name: 'Gail New', relationship: 'Aunt' });
  });
  it('will not overfill a class', async () => {
    const c = await s.owner.post('/classes', { name: 'Tiny', grade_level_id: s.grade.id, academic_year_id: s.year.id, capacity: 1 });
    await s.owner.post('/students', { first_name: 'A', last_name: 'A', class_id: c.id });
    expect((await issue(s.owner, 'POST', '/students', { first_name: 'B', last_name: 'B', class_id: c.id }))[1]).toMatch(/full/);
  });
  it('counts leave against the allowance and stops self-approval', async () => {
    const types = await s.teacher.get('/leave-types'), type = types.find((t: any) => t.days_per_year === 5);
    let monday = plus((8 - new Date(`${today}T00:00:00Z`).getUTCDay()) % 7 || 7); const d = (n: number) => { const x = new Date(`${monday}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
    if (d(0).slice(0, 4) !== d(11).slice(0, 4)) monday = d(14);  // an allowance belongs to one year, so keep clear of the year end
    const l = await s.teacher.post('/leave', { leave_type_id: type.id, starts_on: d(0), ends_on: d(6) }); expect(l.days).toBe(5);
    expect((await issue(s.teacher, 'POST', '/leave', { leave_type_id: type.id, starts_on: d(7), ends_on: d(7) }))[1]).toMatch(/you have 0/);
    expect(await s.teacher.status('POST', `/leave/${l.id}/decide`, { decision: 'approved' })).toBe(403);
    await s.owner.post(`/leave/${l.id}/decide`, { decision: 'approved' });
    expect((await s.owner.get(`/staff-attendance?on_date=${d(1)}`)).find((x: any) => x.id === s.t1.id).status).toBe('on_leave');
  });
  it('lends, blocks double lending, and returns', async () => {
    const b = await s.owner.post('/library/books', { title: 'The River and the Source', author: 'Margaret Ogola', copies: 1 }), [copy] = await s.owner.get(`/library/books/${b.id}/copies`);
    const loan = await s.owner.post('/library/loans', { barcode: copy.barcode.toLowerCase(), student_id: s.s1.id, due_on: plus(7) });
    expect(await s.owner.status('POST', '/library/loans', { barcode: copy.barcode, student_id: s.s2.id, due_on: plus(7) })).toBe(409);
    expect((await s.student.get('/library/loans')).items).toHaveLength(1); expect((await s.student2.get('/library/loans')).items).toHaveLength(0);
    expect((await s.student.get('/library/books')).items[0].free).toBe(0);
    await s.owner.post(`/library/loans/${loan.id}/return`); expect(await s.owner.status('POST', `/library/loans/${loan.id}/return`)).toBe(404);
  });
  it('will not end a bus trip with a child still aboard', async () => {
    const v = await s.owner.post('/transport/vehicles', { registration: 'KDA 001A', capacity: 1 }), r = await s.owner.post('/transport/routes', { name: 'North', vehicle_id: v.id }), st = await s.owner.post(`/transport/routes/${r.id}/stops`, { name: 'Market', pickup_time: '06:40' });
    await s.owner.put(`/transport/routes/${r.id}/riders`, { student_id: s.s1.id, stop_id: st.id });
    expect(await s.owner.status('PUT', `/transport/routes/${r.id}/riders`, { student_id: s.s2.id, stop_id: st.id })).toBe(409);
    const t = await s.owner.post(`/transport/routes/${r.id}/trips`, { direction: 'pickup' });
    expect(await s.owner.status('POST', `/transport/trips/${t.id}/riders`, { student_id: s.s1.id, action: 'alight' })).toBe(409);
    await s.owner.post(`/transport/trips/${t.id}/riders`, { student_id: s.s1.id, action: 'board' });
    expect((await issue(s.owner, 'POST', `/transport/trips/${t.id}/end`))[1]).toMatch(/Still on the bus: Amina/);
    await s.owner.post(`/transport/trips/${t.id}/riders`, { student_id: s.s1.id, action: 'alight' });
    expect(await s.owner.status('POST', `/transport/trips/${t.id}/end`)).toBe(200);
    expect((await s.parent.get('/notifications')).items.map((n: any) => n.title)).toEqual(expect.arrayContaining(['Amina boarded the bus', 'Amina got off the bus']));
  });
  it('targets announcements and events by audience and class', async () => {
    await s.owner.post('/announcements', { title: 'Staff only', body: 'x', audience: 'staff' }); await s.owner.post('/announcements', { title: '7B only', body: 'x', audience: 'everyone', class_id: s.c2.id }); await s.owner.post('/announcements', { title: 'All', body: 'x', audience: 'everyone' });
    const t = async (c: any) => (await c.get('/announcements')).map((a: any) => a.title).sort();
    expect(await t(s.parent)).toEqual(['All']); expect(await t(s.teacher)).toEqual(['All', 'Staff only']); expect(await t(s.other)).toEqual(['7B only', 'All', 'Staff only']);
    const e = await s.owner.post('/events', { title: 'Sports day', audience: 'parents', starts_at: `${plus(3)}T06:00:00Z`, ends_at: `${plus(3)}T12:00:00Z` });
    await s.parent.put(`/events/${e.id}/rsvp`, { response: 'yes' }); expect(await s.student.status('PUT', `/events/${e.id}/rsvp`, { response: 'yes' })).toBe(404);
    expect((await s.owner.get('/events')).events.find((x: any) => x.id === e.id).going).toBe(1);
  });
  it('gives every kind of person a working home page', async () => {
    for (const c of [s.owner, s.teacher, s.other, s.parent, s.student]) expect(await c.get('/home')).toHaveProperty('periods');
    expect(await s.owner.get('/home')).toHaveProperty('finance'); expect(await s.parent.get('/home')).not.toHaveProperty('finance');
  });
});

describe('Vision', () => {
  it('scans signed cards only when switched on, never twice, and never a cancelled or foreign card', async () => {
    await s.owner.post('/vision/cards', { class_id: s.c1.id });
    const card = (await s.owner.get(`/vision/cards?class_id=${s.c1.id}`)).find((c: any) => c.student_id === s.s1.id);
    expect(card.code).not.toContain('Amina');
    expect(await s.teacher.status('POST', '/vision/scan', { code: card.code, direction: 'in' })).toBe(409);
    await s.owner.patch('/vision/capabilities/qr_attendance', { enabled: true });
    expect(await s.teacher.post('/vision/scan', { code: card.code, direction: 'in' })).toMatchObject({ duplicate: false, student: { first_name: 'Amina' } });
    expect(await s.teacher.post('/vision/scan', { code: card.code, direction: 'in' })).toMatchObject({ duplicate: true });
    expect((await s.teacher.post('/vision/scan', { code: card.code, direction: 'out' })).collectors[0].full_name).toBe('Pat Parent');
    expect((await s.teacher.get(`/attendance/register?class_id=${s.c1.id}&on_date=${today}`)).students.find((x: any) => x.id === s.s1.id).scanned_in_at).toBeTruthy();
    expect(await s.teacher.status('POST', '/vision/scan', { code: card.code.slice(0, -2) + 'AA', direction: 'in' })).toBe(422);
    const b = await makeSchool(); await b.owner.patch('/vision/capabilities/qr_attendance', { enabled: true });
    expect(await b.owner.status('POST', '/vision/scan', { code: card.code, direction: 'in' })).toBe(422);
    await s.owner.del(`/vision/cards/${card.card_id}`);
    expect((await issue(s.teacher, 'POST', '/vision/scan', { code: card.code, direction: 'in' }))[1]).toMatch(/cancelled/);
  });
  it('cannot switch on biometrics, by API or by SQL', async () => {
    expect((await issue(s.owner, 'PATCH', '/vision/capabilities/biometric_attendance', { enabled: true }))).toEqual([403, expect.stringMatching(/locked/)]);
    const ctx = { schoolId: s.owner.schoolId, permissions: ['vision.manage'] };
    await expect(withContext(ctx, (tx) => tx.q(`update vision.capabilities set enabled = true`))).rejects.toMatchObject({ code: '42501' });
    await expect(withContext(ctx, (tx) => tx.q(`insert into biometric.validations (method, report_reference, approved_by, expires_at) values ('biometric_attendance', 'x', 'x', now() + interval '1 day')`))).rejects.toMatchObject({ code: '42501' });
  });
  it('keeps consent as a history that cannot be rewritten', async () => {
    const c = { student_id: s.s1.id, guardian_id: s.g1.id, purpose: 'biometric_attendance', evidence: 'Signed form 12' };
    await s.owner.post('/vision/consents', { ...c, decision: 'granted' }); await s.owner.post('/vision/consents', { ...c, decision: 'withdrawn' });
    expect((await s.owner.get('/vision/consents'))).toMatchObject([{ decision: 'withdrawn' }]);
    await expect(withContext({ schoolId: s.owner.schoolId, permissions: ['vision.manage'] }, (tx) => tx.q('delete from biometric.consents'))).rejects.toMatchObject({ code: '42501' });
    expect(await s.teacher.status('GET', '/vision/consents')).toBe(403);
  });
});
