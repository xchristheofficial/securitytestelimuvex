import { randomBytes } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import { Client, join, registerSchool } from '../src/client.ts';

export const shift = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
export const YEAR = new Date().getUTCFullYear();
let app: Awaited<ReturnType<typeof buildApp>>;
export const getApp = async () => (app ??= await buildApp());

/** A small complete school: two classes, two teachers, three students, one parent. */
export async function makeSchool() {
  const app = await getApp(), k = randomBytes(4).toString('hex');
  const owner = await registerSchool(app, { name: `School ${k}`, slug: `s-${k}`, owner: 'Olive Owner', email: `owner-${k}@example.org` });
  const year = await owner.post('/years', { name: String(YEAR), starts_on: `${YEAR}-01-01`, ends_on: `${YEAR + 1}-01-31`, is_current: true });
  const term = await owner.post('/terms', { academic_year_id: year.id, name: 'Term', starts_on: `${YEAR}-01-01`, ends_on: `${YEAR + 1}-01-31` });
  const grade = await owner.post('/grade-levels', { name: 'Grade 7', position: 7 });
  const t1 = await owner.post('/staff', { full_name: 'Tom Teacher', job_title: 'Teacher' }), t2 = await owner.post('/staff', { full_name: 'Uma Other', job_title: 'Teacher' });
  const c1 = await owner.post('/classes', { name: '7A', grade_level_id: grade.id, academic_year_id: year.id, class_teacher_id: t1.id, room: 'R1' });
  const c2 = await owner.post('/classes', { name: '7B', grade_level_id: grade.id, academic_year_id: year.id, class_teacher_id: t2.id, room: 'R2' });
  const maths = await owner.post('/subjects', { name: 'Mathematics', code: 'MAT' });
  const course = await owner.post('/courses', { class_id: c1.id, subject_id: maths.id, teacher_id: t1.id }), course2 = await owner.post('/courses', { class_id: c2.id, subject_id: maths.id, teacher_id: t2.id });
  const mk = (first_name: string, class_id: string) => owner.post('/students', { first_name, last_name: 'Pupil', class_id, date_of_birth: '2013-04-05' });
  const s1 = await mk('Amina', c1.id), s2 = await mk('Brian', c1.id), s3 = await mk('Chloe', c2.id);
  const g1 = await owner.post(`/students/${s1.id}/guardians`, { full_name: 'Pat Parent', phone: '+254700000001', relationship: 'Mother', is_primary: true });
  const teacher = await join(owner, { email: `teacher-${k}@example.org`, name: 'Tom Teacher', role: 'teacher', link: { type: 'staff', id: t1.id } });
  const other = await join(owner, { email: `other-${k}@example.org`, name: 'Uma Other', role: 'teacher', link: { type: 'staff', id: t2.id } });
  const parent = await join(owner, { email: `parent-${k}@example.org`, name: 'Pat Parent', role: 'parent', link: { type: 'guardian', id: g1.id } });
  const student = await studentLogin(owner, s1.id), student2 = await studentLogin(owner, s2.id);
  return { k, owner, teacher, other, parent, student, student2, year, term, grade, t1, t2, c1, c2, maths, course, course2, s1, s2, s3, g1 };
}
export async function studentLogin(owner: Client, id: string) {
  const { username, temporary_password } = await owner.post(`/students/${id}/login`);
  const c = await new Client(owner.app).login(username, temporary_password);
  await c.call('POST', '/api/v1/auth/password', { current_password: temporary_password, new_password: 'a brand new password' });
  c.schoolId = owner.schoolId;
  return c;
}
export type School = Awaited<ReturnType<typeof makeSchool>>;
