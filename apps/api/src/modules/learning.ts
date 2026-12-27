import { z } from 'zod';
import { schemas as S } from '@elimuvex/shared';
import type { Row, Tx } from '../db.ts';
import { conflict, forbidden, invalid } from '../errors.ts';
import type { Router } from '../http.ts';
import { filesFor } from './files.ts';
import { guardianUsers, studentUsers } from './people.ts';

export async function manages(tx: Tx, courseId: string): Promise<boolean> { return (await tx.one('select app.manages_course($1) ok', [courseId])).ok; }
export async function assertManages(tx: Tx, courseId: string) { if (!(await manages(tx, courseId))) throw forbidden('Only the course teacher can do this.'); }
export async function assertCourse(tx: Tx, courseId: string) { await tx.one('select 1 where $1::uuid in (select app.visible_course_ids())', [courseId], 'Course not found'); }
/** The signed-in person's own student record, required to submit work. */
export async function selfStudent(tx: Tx, courseId: string): Promise<Row> {
  const s = await tx.maybe(`select s.* from students s join courses c on c.school_id = s.school_id and c.class_id = s.class_id where s.user_id = app.user_id() and s.status = 'active' and c.id = $1`, [courseId]);
  if (!s) throw forbidden('Only students in this class can do this.');
  return s;
}
const classStudents = async (tx: Tx, courseId: string): Promise<string[]> => (await tx.q(`select s.id from students s join courses c on c.school_id = s.school_id and c.class_id = s.class_id where c.id = $1 and s.status = 'active'`, [courseId])).map((r) => r.id);
export async function tellClass(tx: Tx, courseId: string, title: string, body: string, link: string) { await tx.notify(await studentUsers(tx, await classStudents(tx, courseId)), title, body, link); }

const COURSE = `select co.id, co.class_id, co.subject_id, co.teacher_id, s.name as subject, s.code, c.name as class_name, t.full_name as teacher, app.manages_course(co.id) as can_manage, y.is_current
  from courses co join subjects s on s.school_id = co.school_id and s.id = co.subject_id join classes c on c.school_id = co.school_id and c.id = co.class_id join academic_years y on y.school_id = c.school_id and y.id = c.academic_year_id left join staff t on t.school_id = co.school_id and t.id = co.teacher_id`;

export function learningRoutes(r: Router) {
  // ---- courses
  r.get('/courses', { perm: 'member', summary: 'Courses the caller teaches, takes or follows for a child' }, ({ tx }) => tx.q(`select x.*, (select count(*) from lessons l where l.school_id = app.school_id() and l.course_id = x.id and l.status = 'published') as lessons,
    (select count(*) from submissions b join assignments a on a.school_id = b.school_id and a.id = b.assignment_id where b.school_id = app.school_id() and a.course_id = x.id and b.submitted_at is not null and b.graded_at is null and x.can_manage) as to_mark
    from (${COURSE}) x where x.id in (select app.visible_course_ids()) and x.is_current order by x.class_name, x.subject`));
  r.post('/courses', { perm: 'academics.manage', body: S.courseInput, summary: 'Assign a subject and teacher to a class' }, ({ tx, body }) => tx.insert('courses', body));
  r.put('/courses/:id', { perm: 'academics.manage', body: z.object({ teacher_id: S.id.nullable() }), summary: 'Change the course teacher' }, ({ tx, body, params }) => tx.update('courses', params.id, body));
  r.delete('/courses/:id', { perm: 'academics.manage', summary: 'Remove a course that has nothing in it yet' }, async ({ tx, params }) => {
    if (await tx.maybe('select 1 from lessons where course_id = $1 union all select 1 from assignments where course_id = $1 union all select 1 from quizzes where course_id = $1 union all select 1 from course_posts where course_id = $1 limit 1', [params.id])) throw conflict('This course already has lessons, work or discussion in it, so it cannot be removed.');
    await tx.remove('courses', params.id);
  });
  r.get('/courses/:id', { perm: 'member', summary: 'Course home: lessons, work, quizzes and people' }, async ({ tx, params }) => {
    await assertCourse(tx, params.id);
    const course = await tx.one(`${COURSE} where co.id = $1`, [params.id]);
    const all = course.can_manage;
    return {
      ...course,
      lessons: await tx.q(`select l.id, l.title, l.summary, l.lesson_date, l.status, l.meeting_url is not null as live, exists (select 1 from lesson_progress p where p.lesson_id = l.id and p.student_id in (select app.own_student_ids())) as done, (select count(*) from lesson_progress p where p.lesson_id = l.id) as done_count
        from lessons l where l.course_id = $1 and ($2 or l.status = 'published') order by l.lesson_date desc nulls last, l.created_at desc`, [params.id, all]),
      assignments: await tx.q(`select a.id, a.title, a.due_at, a.max_points, a.status, (select count(*) from submissions s where s.assignment_id = a.id and s.submitted_at is not null) as submitted, (select count(*) from submissions s where s.assignment_id = a.id and s.graded_at is not null) as graded
        from assignments a where a.course_id = $1 and ($2 or a.status <> 'draft') order by a.due_at desc nulls last, a.created_at desc`, [params.id, all]).then((x) => all ? x : x.map(({ submitted, graded, ...a }) => a)),
      my_work: all ? [] : await tx.q(`select s.assignment_id, s.student_id, st.first_name, s.submitted_at, s.is_late, s.points, s.graded_at from submissions s join students st on st.school_id = s.school_id and st.id = s.student_id join assignments a on a.school_id = s.school_id and a.id = s.assignment_id where a.course_id = $1 and s.student_id in (select app.own_student_ids())`, [params.id]),
      quizzes: await tx.q(`select q.id, q.title, q.opens_at, q.closes_at, q.duration_minutes, q.attempts_allowed, q.status, (select count(*) from questions x where x.quiz_id = q.id) as questions, (select max(score / nullif(max_score, 0)) from attempts t where t.quiz_id = q.id and t.status = 'marked' and t.student_id in (select app.own_student_ids())) as my_best
        from quizzes q where q.course_id = $1 and ($2 or q.status <> 'draft') order by q.created_at desc`, [params.id, all]),
      students: all ? await tx.q(`select s.id, s.first_name, s.last_name, s.admission_no from students s where s.class_id = $1 and s.status = 'active' order by s.last_name, s.first_name`, [course.class_id]) : [],
    };
  });
  r.get('/courses/:id/gradebook', { perm: ['learning.teach', 'learning.manage_all'], summary: 'All marks for a course' }, async ({ tx, params }) => {
    await assertManages(tx, params.id);
    return {
      students: await tx.q(`select s.id, s.first_name, s.last_name from students s join courses c on c.school_id = s.school_id and c.class_id = s.class_id where c.id = $1 and s.status = 'active' order by s.last_name, s.first_name`, [params.id]),
      assignments: await tx.q(`select id, title, max_points from assignments where course_id = $1 and status <> 'draft' order by created_at`, [params.id]),
      quizzes: await tx.q(`select id, title from quizzes where course_id = $1 and status <> 'draft' order by created_at`, [params.id]),
      submissions: await tx.q('select s.assignment_id, s.student_id, s.points, s.submitted_at, s.is_late from submissions s join assignments a on a.school_id = s.school_id and a.id = s.assignment_id where a.course_id = $1', [params.id]),
      attempts: await tx.q(`select t.quiz_id, t.student_id, max(t.score) as score, max(t.max_score) as max_score from attempts t join quizzes q on q.school_id = t.school_id and q.id = t.quiz_id where q.course_id = $1 and t.status = 'marked' group by 1, 2`, [params.id]),
    };
  });

  // ---- class discussion
  r.get('/courses/:id/posts', { perm: 'member', summary: 'Class discussion' }, async ({ tx, params }) => {
    await assertCourse(tx, params.id);
    return tx.q(`select p.id, p.parent_id, p.created_at, p.removed_at is not null as removed, case when p.removed_at is null then p.body end as body, u.full_name as author, p.author_id = app.user_id() as mine from course_posts p left join identity.users u on u.id = p.author_id where p.course_id = $1 order by p.created_at desc limit 300`, [params.id]);
  });
  r.post('/courses/:id/posts', { perm: 'member', body: S.postInput, summary: 'Post to the class' }, async ({ tx, params, body }) => {
    if (!(await manages(tx, params.id))) await selfStudent(tx, params.id);
    if (body.parent_id) await tx.one('select id from course_posts where id = $1 and course_id = $2', [body.parent_id, params.id]);
    const p = await tx.insert('course_posts', { ...body, course_id: params.id, author_id: tx.ctx.userId });
    const course = await tx.one(`${COURSE} where co.id = $1`, [params.id]);
    if (course.can_manage) await tellClass(tx, params.id, `New post in ${course.subject}`, body.body.slice(0, 120), `/courses/${params.id}?tab=discussion`);
    return { id: p.id };
  });
  r.delete('/courses/:id/posts/:postId', { perm: 'member', summary: 'Remove a post (own, or any as teacher)' }, async ({ tx, params }) => {
    await assertCourse(tx, params.id);
    await tx.one('update course_posts set removed_at = now() where id = $1 and course_id = $2 and (author_id = app.user_id() or app.manages_course($2)) returning id', [params.postId, params.id]);
  });

  // ---- lessons
  r.post('/courses/:id/lessons', { perm: ['learning.teach', 'learning.manage_all'], body: S.lessonInput, summary: 'Write a lesson' }, async ({ tx, params, body }) => {
    await assertManages(tx, params.id);
    const l = await tx.insert('lessons', { ...body, course_id: params.id, created_by: tx.ctx.userId });
    if (body.status === 'published') await tellClass(tx, params.id, 'New lesson', body.title, `/lessons/${l.id}`);
    return l;
  });
  r.get('/lessons/:id', { perm: 'member', summary: 'Read a lesson' }, async ({ tx, params }) => {
    const l = await tx.one(`select l.*, app.manages_course(l.course_id) as can_manage, s.name as subject, c.name as class_name, exists (select 1 from lesson_progress p join students st on st.school_id = p.school_id and st.id = p.student_id where p.lesson_id = l.id and st.user_id = app.user_id()) as done
      from lessons l join courses co on co.school_id = l.school_id and co.id = l.course_id join subjects s on s.school_id = co.school_id and s.id = co.subject_id join classes c on c.school_id = co.school_id and c.id = co.class_id
      where l.id = $1 and l.course_id in (select app.visible_course_ids()) and (l.status = 'published' or app.manages_course(l.course_id))`, [params.id], 'Lesson not found');
    return { ...l, files: await filesFor(tx, 'lesson', l.id) };
  });
  r.put('/lessons/:id', { perm: ['learning.teach', 'learning.manage_all'], body: S.lessonInput, summary: 'Edit a lesson' }, async ({ tx, params, body }) => {
    const l = await tx.one('select course_id, status from lessons where id = $1', [params.id]);
    await assertManages(tx, l.course_id);
    if (l.status === 'draft' && body.status === 'published') await tellClass(tx, l.course_id, 'New lesson', body.title, `/lessons/${params.id}`);
    return tx.update('lessons', params.id, body);
  });
  r.delete('/lessons/:id', { perm: ['learning.teach', 'learning.manage_all'], summary: 'Delete a lesson' }, async ({ tx, params }) => { await assertManages(tx, (await tx.one('select course_id from lessons where id = $1', [params.id])).course_id); await tx.remove('lessons', params.id); });
  r.put('/lessons/:id/done', { perm: 'member', idempotent: true, body: z.object({ done: z.boolean() }), summary: 'Mark a lesson finished' }, async ({ tx, params, body }) => {
    const l = await tx.one(`select course_id from lessons where id = $1 and status = 'published'`, [params.id]);
    const s = await selfStudent(tx, l.course_id);
    if (body.done) await tx.q('insert into lesson_progress (school_id, lesson_id, student_id) values (app.school_id(), $1, $2) on conflict do nothing', [params.id, s.id]);
    else await tx.q('delete from lesson_progress where lesson_id = $1 and student_id = $2', [params.id, s.id]);
    return { done: body.done };
  });

  // ---- assignments
  r.post('/courses/:id/assignments', { perm: ['learning.teach', 'learning.manage_all'], body: S.assignmentInput, summary: 'Set an assignment' }, async ({ tx, params, body }) => {
    await assertManages(tx, params.id);
    const a = await tx.insert('assignments', { ...body, course_id: params.id, created_by: tx.ctx.userId });
    if (body.status === 'published') await tellClass(tx, params.id, 'New assignment', body.title, `/assignments/${a.id}`);
    return a;
  });
  r.get('/assignments/:id', { perm: 'member', summary: 'Assignment, with own work or all submissions for the teacher' }, async ({ tx, params }) => {
    const a = await tx.one(`select a.*, app.manages_course(a.course_id) as can_manage, s.name as subject, c.name as class_name, co.class_id from assignments a join courses co on co.school_id = a.school_id and co.id = a.course_id join subjects s on s.school_id = co.school_id and s.id = co.subject_id join classes c on c.school_id = co.school_id and c.id = co.class_id
      where a.id = $1 and a.course_id in (select app.visible_course_ids()) and (a.status <> 'draft' or app.manages_course(a.course_id))`, [params.id], 'Assignment not found');
    const submissions = await tx.q(`select st.id as student_id, st.first_name, st.last_name, st.user_id = app.user_id() as mine, s.id, s.body, s.submitted_at, s.is_late, s.points, s.feedback, s.graded_at, (select coalesce(json_agg(json_build_object('id', f.id, 'name', f.name, 'size', f.size, 'mime', f.mime) order by f.created_at), '[]') from files f where f.school_id = s.school_id and f.scope = 'submission' and f.scope_id = s.id) as files
      from students st left join submissions s on s.school_id = st.school_id and s.student_id = st.id and s.assignment_id = $1 where ((st.class_id = $2 and st.status = 'active') or s.id is not null) and ($3 or st.id in (select app.own_student_ids())) order by st.last_name, st.first_name`, [a.id, a.class_id, a.can_manage]);
    // A draft stays private to the student until it is handed in.
    return { ...a, files: await filesFor(tx, 'assignment', a.id), submissions: submissions.map((s) => a.can_manage && !s.submitted_at ? { ...s, body: '', files: [] } : s) };
  });
  r.put('/assignments/:id', { perm: ['learning.teach', 'learning.manage_all'], body: S.assignmentInput, summary: 'Edit an assignment' }, async ({ tx, params, body }) => {
    const a = await tx.one('select course_id, status from assignments where id = $1', [params.id]);
    await assertManages(tx, a.course_id);
    if (await tx.maybe('select 1 from submissions where assignment_id = $1 and points > $2 limit 1', [params.id, body.max_points])) throw invalid('Some work already has more marks than that.', 'max_points');
    if (a.status === 'draft' && body.status === 'published') await tellClass(tx, a.course_id, 'New assignment', body.title, `/assignments/${params.id}`);
    return tx.update('assignments', params.id, body);
  });
  r.put('/assignments/:id/work', { perm: 'member', body: S.submissionInput.extend({ submit: z.boolean().default(false) }), idempotent: true, summary: 'Save own work as a draft, or hand it in' }, async ({ tx, params, body }) => {
    const a = await tx.one(`select * from assignments where id = $1 and status <> 'draft'`, [params.id]);
    const s = await selfStudent(tx, a.course_id);
    const prior = await tx.maybe('select * from submissions where assignment_id = $1 and student_id = $2 for update', [a.id, s.id]);
    if (prior?.graded_at) throw conflict('This work has been marked, so it can no longer change.');
    if (a.status === 'closed') throw conflict('This assignment is closed.');
    const late = !!a.due_at && a.due_at < new Date();
    if (body.submit && late && !a.allow_late) throw conflict('The due date has passed and late work is not accepted.');
    if (body.submit && !body.body.trim() && !(prior && (await filesFor(tx, 'submission', prior.id)).length)) throw invalid('Write an answer or attach a file before handing in.', 'body');
    return tx.one(`insert into submissions (school_id, assignment_id, student_id, body, submitted_at, is_late) values (app.school_id(), $1, $2, $3, case when $4 then now() end, $5)
      on conflict (school_id, assignment_id, student_id) do update set body = excluded.body, submitted_at = coalesce(excluded.submitted_at, submissions.submitted_at), is_late = case when $4 then $5 else submissions.is_late end returning id, body, submitted_at, is_late`, [a.id, s.id, body.body, body.submit, body.submit && late]);
  });
  r.put('/submissions/:id/grade', { perm: ['learning.teach', 'learning.manage_all'], body: S.gradeInput, summary: 'Mark submitted work' }, async ({ tx, params, body }) => {
    const s = await tx.one('select s.*, a.course_id, a.max_points, a.title from submissions s join assignments a on a.school_id = s.school_id and a.id = s.assignment_id where s.id = $1', [params.id]);
    await assertManages(tx, s.course_id);
    if (!s.submitted_at) throw conflict('This work has not been handed in yet.');
    if (body.points > s.max_points) throw invalid(`The most this work can score is ${s.max_points}.`, 'points');
    const out = await tx.update('submissions', params.id, { ...body, graded_at: new Date(), graded_by: tx.ctx.userId });
    await tx.notify([...await studentUsers(tx, [s.student_id]), ...await guardianUsers(tx, [s.student_id])], 'Work marked', `${s.title}: ${body.points} / ${s.max_points}`, `/assignments/${s.assignment_id}`);
    return out;
  });
  r.delete('/submissions/:id/grade', { perm: ['learning.teach', 'learning.manage_all'], summary: 'Return work so the student can revise it' }, async ({ tx, params }) => {
    const s = await tx.one('select s.student_id, s.assignment_id, a.course_id, a.title from submissions s join assignments a on a.school_id = s.school_id and a.id = s.assignment_id where s.id = $1', [params.id]);
    await assertManages(tx, s.course_id);
    await tx.update('submissions', params.id, { points: null, graded_at: null, graded_by: null, submitted_at: null });
    await tx.notify(await studentUsers(tx, [s.student_id]), 'Work returned for changes', s.title, `/assignments/${s.assignment_id}`);
  });
}
