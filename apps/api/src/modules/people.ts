import { z } from 'zod';
import { schemas as S } from '@elimuvex/shared';
import { newToken, openText, sealText } from '../crypto.ts';
import type { Tx } from '../db.ts';
import { conflict, forbidden, invalid } from '../errors.ts';
import { like, pageQuery, paged, type Router, type TenantCtx } from '../http.ts';
import { holders } from './hr.ts';
import { createUser, joinSchool, resetIssuedAccount } from './auth.ts';

export async function assertVisibleStudent(tx: Tx, id: string) { await tx.one('select 1 where $1::uuid in (select app.visible_student_ids())', [id], 'Student not found'); }
/** Attendance, results, behaviour and documents: a narrower group than those who may look the student up. */
export async function assertStudentRecord(tx: Tx, id: string, everyone = false) { await tx.one(everyone ? 'select 1 from students where id = $1' : 'select 1 where $1::uuid in (select app.student_record_ids())', [id], 'Student not found'); }
export async function isOwnStudent(tx: Tx, id: string) { return !!(await tx.maybe('select 1 where $1::uuid in (select app.own_student_ids())', [id])); }
/** User accounts of a student's guardians, for notifications. */
export const guardianUsers = async (tx: Tx, studentIds: string[]): Promise<string[]> => (await tx.q('select distinct g.user_id from student_guardians sg join guardians g on g.school_id = sg.school_id and g.id = sg.guardian_id where sg.student_id = any($1) and g.user_id is not null', [studentIds])).map((r) => r.user_id);
export const studentUsers = async (tx: Tx, studentIds: string[]): Promise<string[]> => (await tx.q('select user_id from students where id = any($1) and user_id is not null', [studentIds])).map((r) => r.user_id);

const nextNo = async (tx: Tx, counter: string, prefix: string) => `${prefix}${String((await tx.one('select app.next_number($1) n', [counter])).n).padStart(4, '0')}`;
async function classHasRoom(tx: Tx, classId: string | null) {
  if (!classId) return;
  await tx.lock(`class:${classId}`);
  const c = await tx.one(`select capacity, name, (select count(*) from students s where s.school_id = classes.school_id and s.class_id = classes.id and s.status = 'active') n from classes where id = $1`, [classId], 'Class not found');
  if (c.capacity && c.n >= c.capacity) throw conflict(`${c.name} is full (${c.capacity} places).`);
}
export async function createStudent(tx: Tx, body: z.output<typeof S.studentInput>) {
  await classHasRoom(tx, body.class_id);
  return tx.insert('students', { ...body, admission_no: body.admission_no ?? await nextNo(tx, 'admission', 'ADM-'), enrolled_on: body.enrolled_on ?? (await tx.one('select app.today() d')).d });
}
export async function createApplication(tx: Tx, body: z.output<typeof S.applicationInput>, source: 'online' | 'office') {
  const reference = await nextNo(tx, 'application', 'APP-');
  const a = await tx.insert('applications', { ...body, reference, source });
  await tx.notify(await holders(tx, 'admissions.manage'), 'New admission application', `${body.first_name} ${body.last_name}`, '/admissions');
  return a;
}

export function peopleRoutes(r: Router) {
  // ---- students: every read is limited to the students this person may see
  r.get('/students', { perm: 'member', query: pageQuery.extend({ class_id: S.id.optional(), status: z.enum(['active', 'graduated', 'transferred', 'withdrawn', 'all']).default('active') }), summary: 'Students the caller may see' }, ({ tx, query }) => paged(tx, `
    select s.id, s.admission_no, s.first_name, s.middle_name, s.last_name, s.gender, s.class_id, s.status, s.user_id is not null as has_login, c.name as class_name
    from students s left join classes c on c.school_id = s.school_id and c.id = s.class_id where s.id in (select app.visible_student_ids()) and ($1::uuid is null or s.class_id = $1) and ($2 = 'all' or s.status = $2)
      and ($3::text is null or concat_ws(' ', s.first_name, s.middle_name, s.last_name) ilike $3 or s.admission_no ilike $3) order by s.last_name, s.first_name, s.id`, [query.class_id ?? null, query.status, like(query.q)], query));
  r.post('/students', { perm: 'students.write', body: S.studentInput, summary: 'Add a student' }, ({ tx, body }) => createStudent(tx, body));
  r.get('/students/:id', { perm: 'member', summary: 'One student' }, async ({ tx, ctx, params }) => {
    await assertVisibleStudent(tx, params.id);
    const s = await tx.one(`select s.*, c.name as class_name, g.name as grade_level, t.full_name as class_teacher, c.class_teacher_id = app.my_staff_id() as my_class, u.username from students s left join classes c on c.school_id = s.school_id and c.id = s.class_id
      left join grade_levels g on g.school_id = c.school_id and g.id = c.grade_level_id left join staff t on t.school_id = c.school_id and t.id = c.class_teacher_id left join identity.users u on u.id = s.user_id where s.id = $1`, [params.id]);
    const full = ctx.can('students.read_all') || s.my_class || await isOwnStudent(tx, params.id);
    if (!full) { delete s.address; delete s.date_of_birth; delete s.previous_school; }
    return {
      ...s, sees_record: !!(await tx.maybe('select 1 where $1::uuid in (select app.student_record_ids())', [params.id])),
      guardians: full ? await tx.q('select g.id, g.full_name, g.phone, g.email, g.occupation, g.address, g.user_id is not null as has_login, sg.relationship, sg.is_primary, sg.can_pickup from student_guardians sg join guardians g on g.school_id = sg.school_id and g.id = sg.guardian_id where sg.student_id = $1 order by sg.is_primary desc, g.full_name', [params.id]) : [],
      history: await tx.q('select e.from_date, e.to_date, c.name as class_name, y.name as academic_year from enrolments e join classes c on c.school_id = e.school_id and c.id = e.class_id join academic_years y on y.school_id = c.school_id and y.id = c.academic_year_id where e.student_id = $1 order by e.from_date desc, e.to_date desc nulls first', [params.id]),
    };
  });
  r.put('/students/:id', { perm: 'students.write', body: S.studentInput, summary: 'Edit a student' }, async ({ tx, params, body }) => {
    const before = await tx.one('select class_id, admission_no from students where id = $1', [params.id]);
    if (body.class_id && body.class_id !== before.class_id) await classHasRoom(tx, body.class_id);
    return tx.update('students', params.id, { ...body, admission_no: body.admission_no ?? before.admission_no, class_id: body.status === 'active' ? body.class_id : null });
  });
  r.post('/students/:id/login', { perm: 'users.manage', summary: 'Issue or reset a school-managed student sign-in' }, async ({ tx, ctx, params }) => {
    const s = await tx.one('select * from students where id = $1', [params.id]);
    const temporary_password = `${newToken(6)}-${newToken(6)}`;
    if (s.user_id) { const username = await resetIssuedAccount(s.user_id, ctx.school.slug, temporary_password); await tx.audit('reset_login', 'students', s.id); return { username, temporary_password }; }
    const username = `${s.admission_no.toLowerCase().replace(/[^a-z0-9-]/g, '')}@${ctx.school.slug}`;
    const userId = await createUser({ username, full_name: `${s.first_name} ${s.last_name}`, password: temporary_password, must_change_password: true });
    const role = await tx.one(`select id from roles where key = 'student'`);
    await joinSchool(tx, userId, [role.id], { type: 'student', id: s.id });
    return { username, temporary_password };
  });

  // ---- guardians
  r.get('/guardians', { perm: ['students.write', 'users.manage'], query: pageQuery, summary: 'Guardians' }, ({ tx, query }) => paged(tx, `select g.*, (select count(*) from student_guardians sg where sg.school_id = g.school_id and sg.guardian_id = g.id) as children from guardians g where ($1::text is null or g.full_name ilike $1 or g.phone ilike $1 or g.email ilike $1) order by g.full_name`, [like(query.q)], query));
  r.post('/students/:id/guardians', { perm: 'students.write', body: S.guardianInput, summary: 'Add a guardian to a student' }, async ({ tx, params, body }) => {
    const { relationship, is_primary, can_pickup, ...g } = body;
    const guardian = await tx.insert('guardians', g);
    await tx.insert('student_guardians', { student_id: params.id, guardian_id: guardian.id, relationship, is_primary, can_pickup });
    return guardian;
  });
  r.post('/students/:id/guardians/link', { perm: 'students.write', body: S.linkGuardianInput, summary: 'Link an existing guardian, for example for a sibling' }, ({ tx, params, body }) => tx.insert('student_guardians', { ...body, student_id: params.id }));
  r.put('/students/:id/guardians/:guardianId', { perm: 'students.write', body: S.guardianInput, summary: 'Edit a guardian' }, async ({ tx, params, body }) => {
    const { relationship, is_primary, can_pickup, ...g } = body;
    await tx.one('update student_guardians set relationship = $3, is_primary = $4, can_pickup = $5 where student_id = $1 and guardian_id = $2 returning student_id', [params.id, params.guardianId, relationship, is_primary, can_pickup]);
    return tx.update('guardians', params.guardianId, g);
  });
  r.delete('/students/:id/guardians/:guardianId', { perm: 'students.write', summary: 'Unlink a guardian' }, async ({ tx, params }) => { await tx.one('delete from student_guardians where student_id = $1 and guardian_id = $2 returning student_id', [params.id, params.guardianId]); });

  // ---- health: encrypted, separately permissioned, every opening is recorded
  const healthContext = (ctx: TenantCtx, id: string) => `health:${ctx.school.id}:${id}`;
  r.get('/students/:id/health', { perm: 'health.read', summary: 'Confidential health record; access is recorded' }, async ({ tx, ctx, params }) => {
    await assertVisibleStudent(tx, params.id);
    const h = await tx.maybe('select h.data_enc, h.updated_at, u.full_name as updated_by from student_health h left join identity.users u on u.id = h.updated_by where h.student_id = $1', [params.id]);
    await tx.audit('view', 'student_health', params.id);
    return h ? { ...JSON.parse(openText(h.data_enc, healthContext(ctx, params.id))), updated_at: h.updated_at, updated_by: h.updated_by } : null;
  });
  r.put('/students/:id/health', { perm: 'health.read', body: S.healthInput, summary: 'Update the health record' }, async ({ tx, ctx, params, body }) => {
    await assertVisibleStudent(tx, params.id);
    await tx.q('insert into student_health (school_id, student_id, data_enc, updated_by) values (app.school_id(), $1, $2, app.user_id()) on conflict (school_id, student_id) do update set data_enc = excluded.data_enc, updated_by = excluded.updated_by, updated_at = now()', [params.id, sealText(JSON.stringify(body), healthContext(ctx, params.id))]);
    return { ok: true };
  });

  // ---- staff
  r.get('/staff', { perm: 'staff.read', query: pageQuery.extend({ status: z.enum(['active', 'on_leave', 'left', 'all']).default('all') }), summary: 'Staff records' }, ({ tx, query }) => paged(tx, `select id, staff_no, full_name, email, phone, job_title, department, employment_type, status, hired_on, user_id is not null as has_login from staff where ($1::text is null or full_name ilike $1 or staff_no ilike $1 or job_title ilike $1 or department ilike $1) and ($2 = 'all' or status = $2) order by full_name`, [like(query.q), query.status], query));
  r.get('/staff/options', { perm: ['academics.manage', 'staff.read', 'library.manage'], summary: 'Active staff names, for choosing a person' }, ({ tx }) => tx.q(`select id, full_name, job_title from staff where status <> 'left' order by full_name`));
  const staffRow = (ctx: TenantCtx, id: string, b: z.output<typeof S.staffInput>) => { const { national_id, ...rest } = b; return { ...rest, national_id_enc: national_id ? sealText(national_id, `staff:${ctx.school.id}:${id}`) : null }; };
  r.post('/staff', { perm: 'staff.write', body: S.staffInput, summary: 'Add a staff member' }, async ({ tx, ctx, body }) => {
    const id = crypto.randomUUID();
    const { national_id_enc, ...row } = await tx.insert('staff', { id, ...staffRow(ctx, id, body), staff_no: body.staff_no ?? await nextNo(tx, 'staff', 'STF-') });
    return row;
  });
  r.get('/staff/:id', { perm: 'staff.read', summary: 'One staff member' }, async ({ tx, ctx, params }) => {
    const { national_id_enc, ...s } = await tx.one('select * from staff where id = $1', [params.id]);
    return {
      ...s, national_id: ctx.can('staff.write') && national_id_enc ? openText(national_id_enc, `staff:${ctx.school.id}:${s.id}`) : null,
      courses: await tx.q('select co.id, sub.name as subject, c.name as class_name from courses co join subjects sub on sub.school_id = co.school_id and sub.id = co.subject_id join classes c on c.school_id = co.school_id and c.id = co.class_id where co.teacher_id = $1 order by c.name, sub.name', [params.id]),
      leave: await tx.q('select l.*, t.name as leave_type from leave_requests l join leave_types t on t.school_id = l.school_id and t.id = l.leave_type_id where l.staff_id = $1 order by l.starts_on desc limit 50', [params.id]),
    };
  });
  r.put('/staff/:id', { perm: 'staff.write', body: S.staffInput, summary: 'Edit a staff member' }, async ({ tx, ctx, params, body }) => {
    const { staff_no, ...rest } = staffRow(ctx, params.id, body);
    const { national_id_enc, ...row } = await tx.update('staff', params.id, { ...rest, ...(staff_no ? { staff_no } : {}) });
    // Leaving ends access at once: the membership is checked on every request.
    if (body.status === 'left' && row.user_id) {
      if (row.user_id === ctx.user.id) throw conflict('You cannot mark yourself as having left.');
      if (await tx.maybe(`select 1 from memberships m join membership_roles mr on mr.school_id = m.school_id and mr.membership_id = m.id join roles r on r.school_id = mr.school_id and r.id = mr.role_id where m.school_id = app.school_id() and m.user_id = $1 and r.key = 'owner'`, [row.user_id])) throw forbidden('This person is a school owner. Change their role first.');
      await tx.q(`update memberships set status = 'suspended' where school_id = app.school_id() and user_id = $1`, [row.user_id]);
    }
    return row;
  });

  // ---- admissions
  r.get('/applications', { perm: 'admissions.manage', query: pageQuery.extend({ status: z.string().max(20).optional() }), summary: 'Admission applications' }, ({ tx, query }) => paged(tx, `select a.*, g.name as grade_level, u.full_name as decided_by_name from applications a join grade_levels g on g.school_id = a.school_id and g.id = a.grade_level_id left join identity.users u on u.id = a.decided_by
    where ($1::text is null or a.status = $1) and ($2::text is null or concat(a.first_name, ' ', a.last_name) ilike $2 or a.reference ilike $2 or a.guardian_name ilike $2) order by a.created_at desc`, [query.status || null, like(query.q)], query));
  r.post('/applications', { perm: 'admissions.manage', body: S.applicationInput, summary: 'Record a paper or walk-in application' }, ({ tx, body }) => createApplication(tx, body, 'office'));
  r.patch('/applications/:id', { perm: 'admissions.manage', body: S.applicationUpdate, summary: 'Move an application forward' }, async ({ tx, params, body }) => {
    const a = await tx.one('select status from applications where id = $1 for update', [params.id]);
    if (a.status === 'enrolled') throw conflict('This applicant is already enrolled.');
    if (body.status === 'declined' && !body.decision_note) throw invalid('Give the reason for declining.', 'decision_note');
    return tx.update('applications', params.id, { ...body, decided_by: tx.ctx.userId });
  });
  r.post('/applications/:id/enrol', { perm: 'admissions.manage', body: S.enrolInput, summary: 'Turn an offered application into a student with a guardian' }, async ({ tx, params, body }) => {
    const a = await tx.one('select * from applications where id = $1 for update', [params.id]);
    if (a.status !== 'offered') throw conflict('Make an offer before enrolling.');
    const student = await createStudent(tx, S.studentInput.parse({ first_name: a.first_name, last_name: a.last_name, date_of_birth: a.date_of_birth, gender: a.gender, previous_school: a.previous_school, class_id: body.class_id }));
    const known = await tx.maybe('select id from guardians where phone = $1 and lower(full_name) = lower($2)', [a.guardian_phone, a.guardian_name]);
    const guardian = known ?? await tx.insert('guardians', { full_name: a.guardian_name, phone: a.guardian_phone, email: a.guardian_email });
    await tx.insert('student_guardians', { student_id: student.id, guardian_id: guardian.id, relationship: a.guardian_relationship, is_primary: true });
    await tx.update('applications', a.id, { status: 'enrolled', student_id: student.id });
    return student;
  });
}
