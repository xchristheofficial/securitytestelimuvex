import { z, type ZodType } from 'zod';
import { schemas as S, type Permission } from '@elimuvex/shared';
import { conflict, invalid } from '../errors.ts';
import type { Router } from '../http.ts';

/** Plain create / list / edit / delete for reference lists. */
export function crud(r: Router, o: { path: string; table: string; schema: ZodType; read: Permission | Permission[] | 'member'; write: Permission; order: string; label: string }) {
  r.get(o.path, { perm: o.read, summary: `List ${o.label}` }, ({ tx }) => tx.q(`select * from ${o.table} order by ${o.order}`));
  r.post(o.path, { perm: o.write, body: o.schema, summary: `Add to ${o.label}` }, ({ tx, body }) => tx.insert(o.table, body as any));
  r.put(`${o.path}/:id`, { perm: o.write, body: o.schema, summary: `Edit ${o.label}` }, ({ tx, body, params }) => tx.update(o.table, params.id, body as any));
  r.delete(`${o.path}/:id`, { perm: o.write, summary: `Remove from ${o.label}` }, ({ tx, params }) => tx.remove(o.table, params.id));
}

export function academicRoutes(r: Router) {
  const write = 'academics.manage' as const;
  r.get('/academics', { perm: 'member', summary: 'Years, terms, grade levels, classes, subjects and periods in one call' }, async ({ tx }) => ({
    years: await tx.q('select * from academic_years order by starts_on desc'),
    terms: await tx.q('select * from terms order by starts_on'),
    grade_levels: await tx.q('select * from grade_levels order by position, name'),
    subjects: await tx.q('select * from subjects order by name'),
    periods: await tx.q('select * from periods order by starts_at'),
    classes: await tx.q(`select c.*, g.name as grade_level, y.name as academic_year, y.is_current, s.full_name as class_teacher, (select count(*) from students x where x.school_id = c.school_id and x.class_id = c.id and x.status = 'active') as students,
      c.id in (select app.taught_class_ids()) as mine from classes c join grade_levels g on g.school_id = c.school_id and g.id = c.grade_level_id join academic_years y on y.school_id = c.school_id and y.id = c.academic_year_id
      left join staff s on s.school_id = c.school_id and s.id = c.class_teacher_id order by y.starts_on desc, g.position, c.name`),
  }));
  const single = async (tx: any, on: boolean) => { if (on) { await tx.lock('current-year'); await tx.q('update academic_years set is_current = false where is_current'); } };
  r.post('/years', { perm: write, body: S.yearInput, summary: 'Add an academic year' }, async ({ tx, body }) => { await single(tx, body.is_current); return tx.insert('academic_years', body); });
  r.put('/years/:id', { perm: write, body: S.yearInput, summary: 'Edit an academic year' }, async ({ tx, body, params }) => { await single(tx, body.is_current); return tx.update('academic_years', params.id, body); });
  r.delete('/years/:id', { perm: write, summary: 'Remove an unused academic year' }, ({ tx, params }) => tx.remove('academic_years', params.id));
  const termInYear = async (tx: any, b: any) => { const y = await tx.one('select * from academic_years where id = $1', [b.academic_year_id]); if (b.starts_on < y.starts_on || b.ends_on > y.ends_on) throw invalid(`A term must fall inside ${y.name}.`, 'starts_on'); };
  r.post('/terms', { perm: write, body: S.termInput, summary: 'Add a term' }, async ({ tx, body }) => { await termInYear(tx, body); return tx.insert('terms', body); });
  r.put('/terms/:id', { perm: write, body: S.termInput, summary: 'Edit a term' }, async ({ tx, body, params }) => { await termInYear(tx, body); return tx.update('terms', params.id, body); });
  r.delete('/terms/:id', { perm: write, summary: 'Remove an unused term' }, ({ tx, params }) => tx.remove('terms', params.id));
  crud(r, { path: '/grade-levels', table: 'grade_levels', schema: S.gradeLevelInput, read: 'member', write, order: 'position, name', label: 'grade levels' });
  crud(r, { path: '/subjects', table: 'subjects', schema: S.subjectInput, read: 'member', write, order: 'name', label: 'subjects' });
  crud(r, { path: '/classes', table: 'classes', schema: S.classInput, read: 'member', write, order: 'name', label: 'classes' });
  crud(r, { path: '/periods', table: 'periods', schema: S.periodInput, read: 'member', write, order: 'starts_at', label: 'periods' });

  r.post('/classes/:id/promote', { perm: write, body: S.promoteInput, summary: 'Move students to another class, keeping their history' }, async ({ tx, body, params }) => {
    const to = await tx.one('select name, capacity from classes where id = $1 for update', [body.to_class_id], 'Choose a class to move students into.');
    const moved = await tx.q(`update students set class_id = $1 where school_id = app.school_id() and class_id = $2 and status = 'active' and id = any($3) returning id`, [body.to_class_id, params.id, body.student_ids]);
    const { n } = await tx.one(`select count(*) n from students where class_id = $1 and status = 'active'`, [body.to_class_id]);
    if (to.capacity && n > to.capacity) throw conflict(`${to.name} holds ${to.capacity}, and this would make ${n} students.`);
    return { moved: moved.length };
  });

  r.get('/grade-bands', { perm: 'member', summary: 'Grading scale' }, ({ tx }) => tx.q('select * from grade_bands order by min_percent desc'));
  r.put('/grade-bands', { perm: write, body: S.gradeBandsInput, summary: 'Replace the grading scale' }, async ({ tx, body }) => {
    if (!body.bands.some((b) => b.min_percent === 0)) throw invalid('One grade must start at 0% so every mark gets a grade.', 'bands');
    await tx.q('delete from grade_bands where school_id = app.school_id()');
    for (const b of body.bands) await tx.insert('grade_bands', b);
    return tx.q('select * from grade_bands order by min_percent desc');
  });

  // ---- timetable
  r.get('/timetable', { perm: 'member', query: z.object({ class_id: S.id.optional(), teacher_id: S.id.optional(), mine: z.stringbool().optional() }), summary: 'Timetable by class, by teacher, or own' }, ({ tx, query }) => tx.q(`
    select t.id, t.weekday, t.period_id, t.course_id, t.class_id, coalesce(t.room, c.room) as room, p.name as period, p.starts_at, p.ends_at, s.name as subject, s.code, c.name as class_name, st.full_name as teacher, co.teacher_id
    from timetable_slots t join periods p on p.school_id = t.school_id and p.id = t.period_id join courses co on co.school_id = t.school_id and co.id = t.course_id join subjects s on s.school_id = co.school_id and s.id = co.subject_id
    join classes c on c.school_id = t.school_id and c.id = t.class_id join academic_years y on y.school_id = c.school_id and y.id = c.academic_year_id left join staff st on st.school_id = co.school_id and st.id = co.teacher_id
    where ($1::uuid is null or t.class_id = $1) and ($2::uuid is null or co.teacher_id = $2) and (y.is_current or $1 is not null)
      and (not $3 or co.teacher_id = app.my_staff_id() or t.class_id in (select class_id from students where id in (select app.own_student_ids())))
    order by t.weekday, p.starts_at, c.name`, [query.class_id ?? null, query.teacher_id ?? null, query.mine ?? false]));
  r.post('/timetable', { perm: write, body: S.slotInput, summary: 'Schedule a lesson; refuses teacher, room and class clashes' }, async ({ tx, body }) => {
    await tx.lock('timetable');
    const course = await tx.one('select co.*, c.academic_year_id, coalesce($2, c.room) as room from courses co join classes c on c.school_id = co.school_id and c.id = co.class_id where co.id = $1', [body.course_id, body.room], 'Choose a course.');
    const period = await tx.one('select * from periods where id = $1', [body.period_id], 'Choose a period.');
    if (period.is_break) throw invalid('That period is a break.', 'period_id');
    const clash = await tx.maybe(`select t.class_id = $4 as same_class, co.teacher_id is not null and co.teacher_id = $5 as same_teacher, c.name as class_name, coalesce(t.room, c.room) as room from timetable_slots t
      join courses co on co.school_id = t.school_id and co.id = t.course_id join classes c on c.school_id = t.school_id and c.id = t.class_id join periods p on p.school_id = t.school_id and p.id = t.period_id
      where t.weekday = $1 and p.starts_at < $3 and p.ends_at > $2 and c.academic_year_id = $7 and (t.class_id = $4 or co.teacher_id = $5 or lower(coalesce(t.room, c.room)) = lower($6)) limit 1`,
      [body.weekday, period.starts_at, period.ends_at, course.class_id, course.teacher_id, course.room, course.academic_year_id]);
    if (clash) throw conflict(clash.same_class ? 'This class already has a lesson then.' : clash.same_teacher ? `The teacher is already with ${clash.class_name} then.` : `Room ${clash.room} is already used by ${clash.class_name} then.`);
    return tx.insert('timetable_slots', { ...body, class_id: course.class_id });
  });
  r.delete('/timetable/:id', { perm: write, summary: 'Remove a scheduled lesson' }, ({ tx, params }) => tx.remove('timetable_slots', params.id));
}
