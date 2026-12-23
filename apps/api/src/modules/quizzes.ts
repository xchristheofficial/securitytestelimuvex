import { schemas as S } from '@elimuvex/shared';
import type { Row, Tx } from '../db.ts';
import { conflict, invalid } from '../errors.ts';
import type { Router } from '../http.ts';
import { assertManages, manages, selfStudent, tellClass } from './learning.ts';

const norm = (v: unknown) => String(v).trim().toLowerCase().replace(/\s+/g, ' ');
/** Marks for one answer, or null when a person has to mark it. Exported for unit tests. */
export function autoMark(q: { kind: string; answer: (string | number)[]; points: number }, response: (string | number)[] | null): number | null {
  if (q.kind === 'essay') return response?.some((r) => String(r).trim()) ? null : 0;
  if (!response?.length) return 0;
  let right = false;
  if (q.kind === 'single' || q.kind === 'true_false') right = String(response[0]) === String(q.answer[0]);
  else if (q.kind === 'multiple') { const a = new Set(q.answer.map(String)), b = new Set(response.map(String)); right = a.size === b.size && [...a].every((x) => b.has(x)); }
  else if (q.kind === 'numeric') { const v = Number(String(response[0]).replace(/,/g, '')); right = String(response[0]).trim() !== '' && Number.isFinite(v) && Math.abs(v - Number(q.answer[0])) <= Number(q.answer[1] ?? 0) + 1e-9; }
  else if (q.kind === 'short') right = q.answer.some((a) => norm(a) === norm(response[0]));
  return right ? q.points : 0;
}

/** Close an attempt: mark what can be marked, leave essays for the teacher. */
async function finish(tx: Tx, attempt: Row): Promise<Row> {
  const questions = await tx.q('select q.*, a.response from questions q left join attempt_answers a on a.school_id = q.school_id and a.question_id = q.id and a.attempt_id = $2 where q.quiz_id = $1', [attempt.quiz_id, attempt.id]);
  let score = 0, max = 0, waiting = false;
  for (const q of questions) {
    max += q.points;
    const points = autoMark(q as any, q.response);
    if (points === null) waiting = true; else score += points;
    await tx.q('insert into attempt_answers (school_id, attempt_id, question_id, response, points, auto_marked) values (app.school_id(), $1, $2, $3, $4, $5) on conflict (school_id, attempt_id, question_id) do update set points = excluded.points, auto_marked = excluded.auto_marked',
      [attempt.id, q.id, JSON.stringify(q.response ?? []), points, points !== null]);
  }
  return tx.update('attempts', attempt.id, { submitted_at: attempt.expires_at && attempt.expires_at < new Date() ? attempt.expires_at : new Date(), status: waiting ? 'submitted' : 'marked', score: waiting ? null : score, max_score: max });
}
const QUIZ = 'select q.*, s.name as subject, c.name as class_name from quizzes q join courses co on co.school_id = q.school_id and co.id = q.course_id join subjects s on s.school_id = co.school_id and s.id = co.subject_id join classes c on c.school_id = co.school_id and c.id = co.class_id';

export function quizRoutes(r: Router) {
  const teach = ['learning.teach', 'learning.manage_all'] as const;
  const owned = async (tx: Tx, id: string) => { const q = await tx.one('select * from quizzes where id = $1', [id], 'Quiz not found'); await assertManages(tx, q.course_id); return q; };
  const editable = async (tx: Tx, id: string) => { const q = await owned(tx, id); if (await tx.maybe('select 1 from attempts where quiz_id = $1 limit 1', [id])) throw conflict('Students have started this quiz, so its questions are locked.'); return q; };
  const checkWindow = (b: { opens_at: string | null; closes_at: string | null }) => { if (b.opens_at && b.closes_at && b.closes_at <= b.opens_at) throw invalid('Closing time must be after opening time.', 'closes_at'); };

  r.post('/courses/:id/quizzes', { perm: [...teach], body: S.quizInput, summary: 'Create a quiz' }, async ({ tx, params, body }) => {
    await assertManages(tx, params.id); checkWindow(body);
    if (body.status !== 'draft') throw invalid('Add questions before publishing.', 'status');
    return tx.insert('quizzes', { ...body, course_id: params.id, created_by: tx.ctx.userId });
  });
  r.put('/quizzes/:id', { perm: [...teach], body: S.quizInput, summary: 'Edit or publish a quiz' }, async ({ tx, params, body }) => {
    const q = await owned(tx, params.id); checkWindow(body);
    if (body.status === 'published' && !(await tx.maybe('select 1 from questions where quiz_id = $1 limit 1', [q.id]))) throw invalid('Add at least one question before publishing.', 'status');
    if (q.status === 'draft' && body.status === 'published') await tellClass(tx, q.course_id, 'New quiz', body.title, `/quizzes/${q.id}`);
    return tx.update('quizzes', q.id, body);
  });
  r.post('/quizzes/:id/questions', { perm: [...teach], body: S.questionInput, summary: 'Add a question' }, async ({ tx, params, body }) => {
    await editable(tx, params.id);
    const { n } = await tx.one('select coalesce(max(position), 0) + 1 n from questions where quiz_id = $1', [params.id]);
    return tx.insert('questions', { ...body, options: JSON.stringify(body.options), answer: JSON.stringify(body.answer), quiz_id: params.id, position: n });
  });
  r.put('/questions/:id', { perm: [...teach], body: S.questionInput, summary: 'Edit a question' }, async ({ tx, params, body }) => { await editable(tx, (await tx.one('select quiz_id from questions where id = $1', [params.id])).quiz_id); return tx.update('questions', params.id, { ...body, options: JSON.stringify(body.options), answer: JSON.stringify(body.answer) }); });
  r.delete('/questions/:id', { perm: [...teach], summary: 'Remove a question' }, async ({ tx, params }) => { await editable(tx, (await tx.one('select quiz_id from questions where id = $1', [params.id])).quiz_id); await tx.remove('questions', params.id); });

  r.get('/quizzes/:id', { perm: 'member', summary: 'Quiz overview. Questions and answers are included only for the teacher' }, async ({ tx, params }) => {
    const q = await tx.one(`${QUIZ} where q.id = $1 and q.course_id in (select app.visible_course_ids())`, [params.id], 'Quiz not found');
    const can_manage = await manages(tx, q.course_id);
    if (!can_manage && q.status === 'draft') await tx.one('select 1 where false', [], 'Quiz not found');
    const { n, points } = await tx.one('select count(*) n, coalesce(sum(points), 0) points from questions where quiz_id = $1', [q.id]);
    return {
      ...q, can_manage, question_count: n, total_points: points, questions: can_manage ? await tx.q('select * from questions where quiz_id = $1 order by position', [q.id]) : undefined,
      attempts: await tx.q(`select t.id, t.student_id, s.first_name, s.last_name, s.user_id = app.user_id() as mine, t.attempt_no, t.started_at, t.submitted_at, t.expires_at, t.status, t.score, t.max_score from attempts t join students s on s.school_id = t.school_id and s.id = t.student_id where t.quiz_id = $1 and ($2 or t.student_id in (select app.own_student_ids())) order by s.last_name, s.first_name, t.attempt_no`, [q.id, can_manage]),
    };
  });
  r.post('/quizzes/:id/attempts', { perm: 'member', summary: 'Start, or carry on with, an attempt' }, async ({ tx, params }) => {
    const q = await tx.one(`select * from quizzes where id = $1 and status = 'published'`, [params.id], 'This quiz is not open.');
    const s = await selfStudent(tx, q.course_id), now = new Date();
    await tx.lock(`attempt:${q.id}:${s.id}`);
    const current = await tx.maybe(`select * from attempts where quiz_id = $1 and student_id = $2 and status = 'in_progress'`, [q.id, s.id]);
    if (current) { if (!current.expires_at || current.expires_at > now) return { id: current.id }; await finish(tx, current); }
    if (q.opens_at && q.opens_at > now) throw conflict('This quiz has not opened yet.');
    if (q.closes_at && q.closes_at <= now) throw conflict('This quiz has closed.');
    const { n } = await tx.one('select count(*) n from attempts where quiz_id = $1 and student_id = $2', [q.id, s.id]);
    if (n >= q.attempts_allowed) throw conflict('You have used all your attempts.');
    const ends = [q.duration_minutes ? now.getTime() + q.duration_minutes * 60_000 : null, q.closes_at?.getTime() ?? null].filter((x): x is number => x !== null);
    const a = await tx.insert('attempts', { quiz_id: q.id, student_id: s.id, attempt_no: n + 1, expires_at: ends.length ? new Date(Math.min(...ends)) : null });
    return { id: a.id };
  });
  r.get('/attempts/:id', { perm: 'member', summary: 'An attempt. Correct answers appear only after it is handed in and the quiz has closed or is out of attempts' }, async ({ tx, params }) => {
    let a = await tx.one(`select t.*, s.first_name, s.last_name, s.user_id = app.user_id() as mine from attempts t join students s on s.school_id = t.school_id and s.id = t.student_id where t.id = $1`, [params.id], 'Attempt not found');
    const q = await tx.one(`${QUIZ} where q.id = $1`, [a.quiz_id]);
    const can_manage = await manages(tx, q.course_id);
    if (!can_manage) await tx.one('select 1 where $1::uuid in (select app.own_student_ids())', [a.student_id], 'Attempt not found');
    if (a.status === 'in_progress' && a.expires_at && a.expires_at < new Date()) a = { ...a, ...await finish(tx, a) };
    const { used } = await tx.one('select count(*) used from attempts where quiz_id = $1 and student_id = $2', [q.id, a.student_id]);
    const over = a.status !== 'in_progress', closed = q.status === 'closed' || (q.closes_at && q.closes_at < new Date());
    const reveal = can_manage || (over && (closed || (!q.closes_at && used >= q.attempts_allowed)));
    const questions = await tx.q('select q.id, q.position, q.kind, q.prompt, q.options, q.points as max_points, q.answer, a.response, a.points, a.feedback from questions q left join attempt_answers a on a.school_id = q.school_id and a.question_id = q.id and a.attempt_id = $2 where q.quiz_id = $1 order by q.position', [q.id, a.id]);
    return { ...a, can_manage, reveal, server_now: new Date(), quiz: { id: q.id, title: q.title, instructions: q.instructions, subject: q.subject, class_name: q.class_name, course_id: q.course_id }, questions: questions.map(({ answer, points, feedback, ...x }) => ({ ...x, ...(reveal ? { answer } : {}), ...(over ? { points, feedback } : {}) })) };
  });
  const open = async (tx: Tx, id: string) => {
    const a = await tx.one(`select t.* from attempts t join students s on s.school_id = t.school_id and s.id = t.student_id where t.id = $1 and s.user_id = app.user_id() for update of t`, [id], 'Attempt not found');
    if (a.status !== 'in_progress') throw conflict('This attempt has been handed in.');
    return a;
  };
  r.put('/attempts/:id/answer', { perm: 'member', body: S.answerInput, summary: 'Save one answer' }, async ({ tx, params, body }) => {
    const a = await open(tx, params.id);
    if (a.expires_at && a.expires_at.getTime() + 5000 < Date.now()) throw conflict('Time is up.');
    await tx.one('select id from questions where id = $1 and quiz_id = $2', [body.question_id, a.quiz_id]);
    await tx.q('insert into attempt_answers (school_id, attempt_id, question_id, response) values (app.school_id(), $1, $2, $3) on conflict (school_id, attempt_id, question_id) do update set response = excluded.response', [a.id, body.question_id, JSON.stringify(body.response)]);
    return { saved: true };
  });
  r.post('/attempts/:id/submit', { perm: 'member', summary: 'Hand in' }, async ({ tx, params }) => { const a = await finish(tx, await open(tx, params.id)); return { status: a.status, score: a.score, max_score: a.max_score }; });
  r.put('/attempts/:id/marks', { perm: [...teach], body: S.markAnswersInput, summary: 'Mark written answers, or adjust marks' }, async ({ tx, params, body }) => {
    const a = await tx.one('select t.*, q.course_id, q.title from attempts t join quizzes q on q.school_id = t.school_id and q.id = t.quiz_id where t.id = $1', [params.id]);
    await assertManages(tx, a.course_id);
    if (a.status === 'in_progress') throw conflict('The student is still working on this.');
    for (const m of body.marks) {
      const q = await tx.one('select points from questions where id = $1 and quiz_id = $2', [m.question_id, a.quiz_id]);
      if (m.points > q.points) throw invalid(`That question is worth ${q.points} at most.`, 'marks');
      await tx.one('update attempt_answers set points = $3, feedback = $4, auto_marked = false where attempt_id = $1 and question_id = $2 returning question_id', [a.id, m.question_id, m.points, m.feedback]);
    }
    const t = await tx.one('select sum(points) score, count(*) filter (where points is null) waiting from attempt_answers where attempt_id = $1', [a.id]);
    const out = await tx.update('attempts', a.id, { status: t.waiting ? 'submitted' : 'marked', score: t.waiting ? null : t.score });
    if (!t.waiting && a.status !== 'marked') await tx.notify((await tx.q('select user_id from students where id = $1', [a.student_id])).map((x) => x.user_id), 'Quiz marked', `${a.title}: ${out.score} / ${out.max_score}`, `/attempts/${a.id}`);
    return out;
  });
}
