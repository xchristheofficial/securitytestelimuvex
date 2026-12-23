import { z } from 'zod';
import { gradeFor, schemas as S } from '@elimuvex/shared';
import type { Row, Tx } from '../db.ts';
import { conflict, forbidden, invalid } from '../errors.ts';
import type { Router, TenantCtx } from '../http.ts';
import { assertStudentRecord, guardianUsers, studentUsers } from './people.ts';

const round = (n: number) => Math.round(n * 10) / 10;
/** Totals, mean and shared-rank position for one class. Exported for unit tests. */
export function rank(students: { id: string }[], papers: { id: string; max_marks: number }[], marks: { paper_id: string; student_id: string; marks: number | null; is_absent: boolean }[]) {
  const byKey = new Map(marks.map((m) => [`${m.paper_id}:${m.student_id}`, m]));
  const rows = students.map((s) => {
    const percents = papers.flatMap((p) => { const m = byKey.get(`${p.id}:${s.id}`); return !m ? [] : m.is_absent ? [0] : m.marks === null ? [] : [(m.marks / p.max_marks) * 100]; });
    return { student_id: s.id, sat: percents.length, mean: percents.length ? percents.reduce((a, b) => a + b, 0) / percents.length : null };
  });
  const ordered = rows.filter((r) => r.mean !== null).map((r) => round(r.mean!)).sort((a, b) => b - a);
  return rows.map((r) => ({ ...r, mean: r.mean === null ? null : round(r.mean), position: r.mean === null ? null : ordered.indexOf(round(r.mean)) + 1, out_of: ordered.length }));
}
const PAPERS = `select p.*, s.name as subject, s.code, c.name as class_name, co.class_id, t.full_name as teacher, (co.teacher_id = app.my_staff_id()) as mine, (select count(*) from exam_marks m where m.school_id = p.school_id and m.paper_id = p.id and (m.marks is not null or m.is_absent)) as entered, (select count(*) from students x where x.school_id = p.school_id and x.class_id = co.class_id and x.status = 'active') as enrolled
  from exam_papers p join courses co on co.school_id = p.school_id and co.id = p.course_id join subjects s on s.school_id = co.school_id and s.id = co.subject_id join classes c on c.school_id = co.school_id and c.id = co.class_id left join staff t on t.school_id = co.school_id and t.id = co.teacher_id`;

async function classResults(tx: Tx, examId: string, classId: string) {
  const papers = await tx.q(`${PAPERS} where p.exam_id = $1 and co.class_id = $2 order by s.name`, [examId, classId]);
  const marks = await tx.q('select m.* from exam_marks m join exam_papers p on p.school_id = m.school_id and p.id = m.paper_id join courses co on co.school_id = p.school_id and co.id = p.course_id where p.exam_id = $1 and co.class_id = $2', [examId, classId]);
  // Include anyone with marks even if they have since moved class, so past results do not change.
  const students = await tx.q(`select id, first_name, last_name, admission_no from students where (class_id = $1 and status = 'active') or id = any($2) order by last_name, first_name`, [classId, marks.map((m) => m.student_id)]);
  return { papers, marks, students, ranking: rank(students as any, papers as any, marks as any) };
}

/** Published results keep the scale they were published with. */
const scaleOf = async (tx: Tx, examId: string): Promise<any[]> => (await tx.one('select scale from exams where id = $1', [examId], 'Exam not found')).scale ?? tx.q('select label, min_percent, points, descriptor from grade_bands order by min_percent desc');

export function examRoutes(r: Router) {
  const sees = (ctx: TenantCtx) => ctx.can('exams.manage', 'learning.teach', 'learning.manage_all');
  r.get('/exams', { perm: 'member', summary: 'Exams. Students and parents see published ones' }, ({ tx, ctx }) => tx.q(`select e.*, t.name as term, y.name as academic_year, (select count(*) from exam_papers p where p.school_id = e.school_id and p.exam_id = e.id) as papers from exams e join terms t on t.school_id = e.school_id and t.id = e.term_id join academic_years y on y.school_id = t.school_id and y.id = t.academic_year_id
    where $1 or e.status = 'published' order by coalesce(e.starts_on, t.starts_on) desc, e.created_at desc`, [sees(ctx)]));
  r.post('/exams', { perm: 'exams.manage', body: S.examInput, summary: 'Create an exam' }, ({ tx, body }) => tx.insert('exams', body));
  r.get('/exams/:id', { perm: ['exams.manage', 'learning.teach', 'learning.manage_all'], summary: 'Exam with its papers' }, async ({ tx, params }) => ({
    ...await tx.one('select e.*, t.name as term from exams e join terms t on t.school_id = e.school_id and t.id = e.term_id where e.id = $1', [params.id], 'Exam not found'),
    papers: await tx.q(`${PAPERS} where p.exam_id = $1 and (app.has_perm('exams.manage') or app.has_perm('learning.manage_all') or co.teacher_id = app.my_staff_id() or c.class_teacher_id = app.my_staff_id()) order by c.name, s.name`, [params.id]),
  }));
  r.put('/exams/:id', { perm: 'exams.manage', body: S.examInput, summary: 'Edit an exam' }, ({ tx, body, params }) => tx.update('exams', params.id, body));
  r.post('/exams/:id/papers/generate', { perm: 'exams.manage', body: S.generatePapersInput, summary: 'Create a paper for every course in the chosen classes' }, async ({ tx, params, body }) => {
    const e = await tx.one('select status from exams where id = $1', [params.id]);
    if (e.status === 'published') throw conflict('Reopen the exam before adding papers.');
    const made = await tx.q('insert into exam_papers (school_id, exam_id, course_id, max_marks) select school_id, $1, id, $3 from courses where school_id = app.school_id() and class_id = any($2) on conflict do nothing returning id', [params.id, body.class_ids, body.max_marks]);
    return { created: made.length };
  });
  r.put('/papers/:id', { perm: 'exams.manage', body: S.paperInput.omit({ course_id: true }), summary: 'Set paper date and maximum marks' }, async ({ tx, params, body }) => {
    if (await tx.maybe('select 1 from exam_marks where paper_id = $1 and marks > $2 limit 1', [params.id, body.max_marks])) throw invalid('Some marks already entered are higher than that.', 'max_marks');
    if (await tx.maybe(`select 1 from exam_papers p join exams e on e.school_id = p.school_id and e.id = p.exam_id where p.id = $1 and e.status = 'published'`, [params.id])) throw conflict('Reopen the exam before changing papers.');
    return tx.update('exam_papers', params.id, body);
  });
  r.delete('/papers/:id', { perm: 'exams.manage', summary: 'Remove a paper with no marks' }, async ({ tx, params }) => { if (await tx.maybe('select 1 from exam_marks where paper_id = $1 limit 1', [params.id])) throw conflict('This paper already has marks.'); await tx.remove('exam_papers', params.id); });

  const canMark = async (tx: Tx, ctx: TenantCtx, paperId: string) => {
    const p = await tx.one(`${PAPERS} where p.id = $1`, [paperId], 'Paper not found');
    if (!ctx.can('exams.manage') && !p.mine) throw forbidden('Only the subject teacher can enter these marks.');
    return p;
  };
  r.get('/papers/:id/marks', { perm: ['exams.manage', 'learning.teach'], summary: 'Mark sheet for one paper' }, async ({ tx, ctx, params }) => {
    const paper = await canMark(tx, ctx, params.id);
    const exam = await tx.one('select id, name, status from exams where id = $1', [paper.exam_id]);
    return { paper, exam, students: await tx.q(`select s.id, s.first_name, s.last_name, s.admission_no, m.marks, coalesce(m.is_absent, false) as is_absent, m.remark from students s left join exam_marks m on m.school_id = s.school_id and m.student_id = s.id and m.paper_id = $1 where (s.class_id = $2 and s.status = 'active') or m.paper_id is not null order by s.last_name, s.first_name`, [paper.id, paper.class_id]) };
  });
  r.put('/papers/:id/marks', { perm: ['exams.manage', 'learning.teach'], body: S.examMarksInput, idempotent: true, summary: 'Save marks' }, async ({ tx, ctx, params, body }) => {
    const paper = await canMark(tx, ctx, params.id);
    const over = body.marks.find((m) => m.marks !== null && m.marks > paper.max_marks);
    if (over) throw invalid(`Marks cannot be above ${paper.max_marks}.`, 'marks');
    const ids = body.marks.map((m) => m.student_id);
    const { n } = await tx.one('select count(*) n from students s where s.id = any($1) and (s.class_id = $2 or exists (select 1 from exam_marks m where m.paper_id = $3 and m.student_id = s.id))', [ids, paper.class_id, paper.id]);
    if (n !== new Set(ids).size) throw invalid('A student on this sheet is not in this class.', 'marks');
    await tx.q(`insert into exam_marks (school_id, paper_id, student_id, marks, is_absent, remark, entered_by) select app.school_id(), $1, x.student_id, case when x.is_absent then null else x.marks end, x.is_absent, x.remark, app.user_id() from jsonb_to_recordset($2::jsonb) as x(student_id uuid, marks numeric, is_absent boolean, remark text)
      on conflict (school_id, paper_id, student_id) do update set marks = excluded.marks, is_absent = excluded.is_absent, remark = excluded.remark, entered_by = excluded.entered_by`, [paper.id, JSON.stringify(body.marks)]);
    return { saved: ids.length };
  });
  r.post('/exams/:id/publish', { perm: 'exams.manage', body: z.object({ allow_missing: z.boolean().default(false) }), summary: 'Publish results: freezes marks and tells students and parents' }, async ({ tx, params, body }) => {
    const papers = await tx.q(`${PAPERS} where p.exam_id = $1`, [params.id]);
    if (!papers.length) throw conflict('Add papers before publishing.');
    const missing = papers.reduce((n, p) => n + Math.max(0, p.enrolled - p.entered), 0);
    if (missing && !body.allow_missing) throw conflict(`${missing === 1 ? '1 mark is' : `${missing} marks are`} still missing. Publish anyway to leave them blank.`);
    const e = await tx.one(`update exams set status = 'published', published_at = now(), scale = $2 where id = $1 and status = 'marking' returning name`, [params.id, JSON.stringify(await tx.q('select label, min_percent, points, descriptor from grade_bands order by min_percent desc'))], 'This exam is already published.');
    const ids = (await tx.q('select distinct m.student_id from exam_marks m join exam_papers p on p.school_id = m.school_id and p.id = m.paper_id where p.exam_id = $1', [params.id])).map((x: Row) => x.student_id);
    await tx.notify([...await studentUsers(tx, ids), ...await guardianUsers(tx, ids)], 'Results published', e.name, '/exams');
    return { published: ids.length };
  });
  r.post('/exams/:id/reopen', { perm: 'exams.manage', body: S.voidInput, summary: 'Reopen published results for correction, with a reason' }, async ({ tx, params, body }) => {
    await tx.one(`update exams set status = 'marking', published_at = null, scale = null where id = $1 and status = 'published' returning id`, [params.id]);
    await tx.audit('reopen', 'exams', params.id, { reason: body.reason });
    return { ok: true };
  });
  r.get('/exams/:id/results', { perm: ['exams.manage', 'learning.teach', 'learning.manage_all'], query: z.object({ class_id: S.id }), summary: 'Class result sheet' }, async ({ tx, ctx, params, query }) => {
    if (!ctx.can('exams.manage', 'learning.manage_all') && !(await tx.maybe('select 1 from classes where id = $1 and class_teacher_id = app.my_staff_id()', [query.class_id]))) throw forbidden('Only the class teacher can see the whole result sheet.');
    return { ...await classResults(tx, params.id, query.class_id), bands: await scaleOf(tx, params.id) };
  });
  r.get('/exams/:id/report/:studentId', { perm: 'member', summary: 'One report card' }, async ({ tx, ctx, params }) => {
    await assertStudentRecord(tx, params.studentId, ctx.can('exams.manage', 'learning.manage_all'));
    const exam = await tx.one('select e.*, t.name as term, y.name as academic_year from exams e join terms t on t.school_id = e.school_id and t.id = e.term_id join academic_years y on y.school_id = t.school_id and y.id = t.academic_year_id where e.id = $1', [params.id], 'Exam not found');
    if (exam.status !== 'published' && !sees(ctx)) throw conflict('These results have not been published yet.');
    const student = await tx.one('select s.id, s.first_name, s.middle_name, s.last_name, s.admission_no, s.class_id from students s where s.id = $1', [params.studentId]);
    // The class is the one the marks were earned in, not necessarily today's.
    const sat = await tx.maybe('select co.class_id, c.name from exam_marks m join exam_papers p on p.school_id = m.school_id and p.id = m.paper_id join courses co on co.school_id = p.school_id and co.id = p.course_id join classes c on c.school_id = co.school_id and c.id = co.class_id where p.exam_id = $1 and m.student_id = $2 limit 1', [params.id, params.studentId]);
    if (!sat) throw conflict('No marks are recorded for this student.');
    const { papers, marks, ranking } = await classResults(tx, params.id, sat.class_id);
    const bands = await scaleOf(tx, params.id);
    const mine = ranking.find((x) => x.student_id === params.studentId)!;
    const attendance = await tx.one(`select count(*) total, count(*) filter (where m.status in ('present', 'late')) attended from attendance_marks m join attendance_registers r on r.school_id = m.school_id and r.id = m.register_id join terms t on t.school_id = r.school_id and t.id = $2 where m.student_id = $1 and r.on_date between t.starts_on and t.ends_on`, [params.studentId, exam.term_id]);
    return {
      exam, student: { ...student, class_name: sat.name }, ...mine, grade: mine.mean === null ? null : gradeFor(mine.mean, bands), attendance,
      subjects: papers.flatMap((p) => { const m = marks.find((x) => x.paper_id === p.id && x.student_id === params.studentId); if (!m) return []; const percent = m.marks === null ? null : round((m.marks / p.max_marks) * 100); return [{ subject: p.subject, teacher: p.teacher, marks: m.marks, max_marks: p.max_marks, is_absent: m.is_absent, percent, grade: percent === null ? null : gradeFor(percent, bands), remark: m.remark }]; }),
      comment: await tx.maybe('select c.comment, u.full_name as author from report_comments c left join identity.users u on u.id = c.author_id where c.exam_id = $1 and c.student_id = $2', [params.id, params.studentId]),
    };
  });
  r.put('/exams/:id/comment', { perm: ['exams.manage', 'learning.teach'], body: S.reportCommentInput, summary: 'Class teacher comment on a report card' }, async ({ tx, ctx, params, body }) => {
    if (!ctx.can('exams.manage') && !(await tx.maybe('select 1 from students s join classes c on c.school_id = s.school_id and c.id = s.class_id where s.id = $1 and c.class_teacher_id = app.my_staff_id()', [body.student_id]))) throw forbidden('Only the class teacher can comment on this report.');
    await tx.q('insert into report_comments (school_id, exam_id, student_id, comment, author_id) values (app.school_id(), $1, $2, $3, app.user_id()) on conflict (school_id, exam_id, student_id) do update set comment = excluded.comment, author_id = excluded.author_id', [params.id, body.student_id, body.comment]);
    return { ok: true };
  });
}
