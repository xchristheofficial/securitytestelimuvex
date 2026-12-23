import { z } from 'zod';
import { schemas as S } from '@elimuvex/shared';
import type { Tx } from '../db.ts';
import { conflict, forbidden, invalid } from '../errors.ts';
import type { Router, TenantCtx } from '../http.ts';
import { assertStudentRecord, guardianUsers } from './people.ts';

export async function assertCanTake(tx: Tx, ctx: TenantCtx, classId: string, date?: string) {
  if (ctx.can('attendance.manage')) return;
  if (!(await tx.maybe('select 1 where $1::uuid in (select app.taught_class_ids())', [classId]))) throw forbidden('You can only take registers for classes you teach.');
  if (date && (await tx.maybe('select 1 where $1::date < app.today() - 7', [date]))) throw forbidden('Registers older than 7 days can only be corrected by the school office.');
}

export function attendanceRoutes(r: Router) {
  const where = z.object({ class_id: S.id, on_date: S.isoDate, session: z.enum(['day', 'am', 'pm']).default('day') });
  r.get('/attendance/register', { perm: ['attendance.take', 'attendance.manage'], query: where, summary: 'One class register, with any gate scans for that day' }, async ({ tx, ctx, query }) => {
    await assertCanTake(tx, ctx, query.class_id);
    const register = await tx.maybe('select r.id, r.taken_at, u.full_name as taken_by from attendance_registers r left join identity.users u on u.id = r.taken_by where r.class_id = $1 and r.on_date = $2 and r.session = $3', [query.class_id, query.on_date, query.session]);
    const students = await tx.q(`select s.id, s.first_name, s.last_name, s.admission_no, m.status, m.note, (select min(g.at) from vision.gate_events g where g.school_id = s.school_id and g.student_id = s.id and g.direction = 'in' and (g.at at time zone $4)::date = $2) as scanned_in_at
      from students s left join attendance_marks m on m.school_id = s.school_id and m.student_id = s.id and m.register_id = $3 where (s.class_id = $1 and s.status = 'active') or m.register_id is not null order by s.last_name, s.first_name`, [query.class_id, query.on_date, register?.id ?? null, ctx.school.timezone]);
    return { register, students };
  });
  r.put('/attendance/register', { perm: ['attendance.take', 'attendance.manage'], body: S.registerInputAttendance, idempotent: true, summary: 'Save a class register. Safe to retry with an Idempotency-Key' }, async ({ tx, ctx, body }) => {
    await assertCanTake(tx, ctx, body.class_id, body.on_date);
    if (await tx.maybe('select 1 where $1::date > app.today()', [body.on_date])) throw invalid('A register cannot be taken for a future date.', 'on_date');
    const ids = body.marks.map((m) => m.student_id);
    if (new Set(ids).size !== ids.length) throw invalid('A student appears twice.', 'marks');
    const reg = await tx.one(`insert into attendance_registers (school_id, class_id, on_date, session, taken_by) values (app.school_id(), $1, $2, $3, app.user_id())
      on conflict (school_id, class_id, on_date, session) do update set taken_by = app.user_id(), taken_at = now() returning id`, [body.class_id, body.on_date, body.session]);
    const { n } = await tx.one('select count(*) n from students s where s.id = any($1) and (s.class_id = $2 or exists (select 1 from attendance_marks m where m.register_id = $3 and m.student_id = s.id))', [ids, body.class_id, reg.id]);
    if (n !== ids.length) throw invalid('A student on this register is not in this class.', 'marks');
    const newlyAbsent = (await tx.q(`with incoming as (select * from jsonb_to_recordset($2::jsonb) as x(student_id uuid, status text, note text)),
      before as (select student_id, status from attendance_marks where register_id = $1),
      saved as (insert into attendance_marks (school_id, register_id, student_id, status, note) select app.school_id(), $1, student_id, status, note from incoming on conflict (school_id, register_id, student_id) do update set status = excluded.status, note = excluded.note returning student_id, status)
      select s.student_id from saved s left join before b on b.student_id = s.student_id where s.status = 'absent' and b.status is distinct from 'absent'`, [reg.id, JSON.stringify(body.marks)])).map((x) => x.student_id);
    for (const id of newlyAbsent) {
      const s = await tx.one('select first_name from students where id = $1', [id]);
      await tx.notify(await guardianUsers(tx, [id]), `${s.first_name} was marked absent`, `Register for ${body.on_date}. Contact the school if this is unexpected.`, `/students/${id}`);
    }
    return { id: reg.id, saved: ids.length };
  });
  r.get('/attendance/day', { perm: ['attendance.manage', 'leadership.dashboard', 'attendance.take'], query: z.object({ on_date: S.isoDate }), summary: 'Register status for every class the caller may see' }, ({ tx, query }) => tx.q(`
    select c.id as class_id, c.name as class_name, r.session, r.taken_at, u.full_name as taken_by, (select count(*) from students s where s.school_id = c.school_id and s.class_id = c.id and s.status = 'active') as enrolled,
      count(m.*) filter (where m.status = 'present') as present, count(m.*) filter (where m.status = 'absent') as absent, count(m.*) filter (where m.status = 'late') as late, count(m.*) filter (where m.status = 'excused') as excused
    from classes c join academic_years y on y.school_id = c.school_id and y.id = c.academic_year_id and y.is_current left join attendance_registers r on r.school_id = c.school_id and r.class_id = c.id and r.on_date = $1
    left join attendance_marks m on m.school_id = r.school_id and m.register_id = r.id left join identity.users u on u.id = r.taken_by
    where app.has_perm('attendance.manage') or app.has_perm('leadership.dashboard') or c.id in (select app.taught_class_ids()) group by c.school_id, c.id, c.name, r.id, r.session, r.taken_at, u.full_name order by c.name, r.session`, [query.on_date]));
  r.get('/students/:id/attendance', { perm: 'member', summary: 'Attendance history for one student' }, async ({ tx, ctx, params }) => {
    await assertStudentRecord(tx, params.id, ctx.can('attendance.manage'));
    const records = await tx.q('select r.on_date, r.session, m.status, m.note from attendance_marks m join attendance_registers r on r.school_id = m.school_id and r.id = m.register_id where m.student_id = $1 order by r.on_date desc, r.session desc limit 400', [params.id]);
    const totals = await tx.one(`select count(*) total, count(*) filter (where status in ('present', 'late')) attended, count(*) filter (where status = 'absent') absent, count(*) filter (where status = 'late') late, count(*) filter (where status = 'excused') excused from attendance_marks where student_id = $1`, [params.id]);
    return { records, totals };
  });
  r.get('/staff-attendance', { perm: ['staff.read', 'staff.write'], query: z.object({ on_date: S.isoDate }), summary: 'Staff attendance for a day' }, ({ tx, query }) => tx.q(`select s.id, s.full_name, s.job_title, coalesce(a.status, case when exists (select 1 from leave_requests l where l.school_id = s.school_id and l.staff_id = s.id and l.status = 'approved' and $1::date between l.starts_on and l.ends_on) then 'on_leave' end) as status, a.status is not null as recorded
    from staff s left join staff_attendance a on a.school_id = s.school_id and a.staff_id = s.id and a.on_date = $1 where s.status <> 'left' order by s.full_name`, [query.on_date]));
  r.put('/staff-attendance', { perm: 'staff.write', body: S.staffAttendanceInput, summary: 'Save staff attendance for a day' }, async ({ tx, body }) => {
    if (await tx.maybe('select 1 where $1::date > app.today()', [body.on_date])) throw conflict('Attendance cannot be recorded for a future date.');
    await tx.q(`insert into staff_attendance (school_id, staff_id, on_date, status, recorded_by) select app.school_id(), x.staff_id, $1, x.status, app.user_id() from jsonb_to_recordset($2::jsonb) as x(staff_id uuid, status text)
      on conflict (school_id, staff_id, on_date) do update set status = excluded.status, recorded_by = excluded.recorded_by`, [body.on_date, JSON.stringify(body.marks)]);
    return { saved: body.marks.length };
  });
}
