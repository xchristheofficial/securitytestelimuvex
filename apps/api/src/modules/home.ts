import type { Router } from '../http.ts';
import { audienceParams, audienceSql } from './comms.ts';

/** The day at a glance. Each block is included only when the caller may see it. */
export function homeRoutes(r: Router) {
  r.get('/home', { perm: 'member', summary: 'Today for the signed-in person' }, async ({ tx, ctx }) => {
    const { today, weekday } = await tx.one('select app.today() today, extract(isodow from app.today())::int weekday');
    const out: Record<string, unknown> = {
      today, weekday,
      periods: await tx.q('select id, name, starts_at, ends_at, is_break from periods order by starts_at'),
      lessons: await tx.q(`select t.id, t.period_id, t.course_id, t.class_id, s.name as subject, c.name as class_name, coalesce(t.room, c.room) as room, st.full_name as teacher from timetable_slots t join courses co on co.school_id = t.school_id and co.id = t.course_id join subjects s on s.school_id = co.school_id and s.id = co.subject_id join classes c on c.school_id = t.school_id and c.id = t.class_id
        join academic_years y on y.school_id = c.school_id and y.id = c.academic_year_id and y.is_current left join staff st on st.school_id = co.school_id and st.id = co.teacher_id where t.weekday = $1 and (co.teacher_id = app.my_staff_id() or t.class_id in (select class_id from students where id in (select app.own_student_ids()))) order by c.name`, [weekday]),
      announcements: await tx.q(`select a.id, a.title, a.body, a.is_pinned, a.created_at, u.full_name as author from announcements a left join identity.users u on u.id = a.author_id where ${audienceSql('a')} order by a.is_pinned desc, a.created_at desc limit 4`, audienceParams(ctx, false)),
      events: await tx.q(`select e.id, e.title, e.location, e.starts_at, e.ends_at from events e where ${audienceSql('e')} and e.ends_at > now() order by e.starts_at limit 5`, audienceParams(ctx, false)),
    };
    if (ctx.can('leadership.dashboard', 'attendance.manage')) {
      out.registers = await tx.q(`select c.id as class_id, c.name as class_name, r.id is not null as taken, (select count(*) from students s where s.school_id = c.school_id and s.class_id = c.id and s.status = 'active') as enrolled, count(m.*) as marked, count(m.*) filter (where m.status in ('present', 'late')) as attended, count(m.*) filter (where m.status = 'absent') as absent
        from classes c join academic_years y on y.school_id = c.school_id and y.id = c.academic_year_id and y.is_current join grade_levels g on g.school_id = c.school_id and g.id = c.grade_level_id left join lateral (select id from attendance_registers x where x.school_id = c.school_id and x.class_id = c.id and x.on_date = app.today() order by taken_at desc limit 1) r on true left join attendance_marks m on m.school_id = c.school_id and m.register_id = r.id
        group by c.school_id, c.id, c.name, g.position, r.id order by g.position, c.name`);
      out.trend = await tx.q(`select r.on_date, count(*) as total, count(*) filter (where m.status in ('present', 'late')) as attended from attendance_registers r join attendance_marks m on m.school_id = r.school_id and m.register_id = r.id where r.on_date > app.today() - 28 group by 1 order by 1`);
    }
    if (ctx.can('leadership.dashboard')) {
      out.school = await tx.one(`select (select count(*) from students where status = 'active') students, (select count(*) from staff where status = 'active') staff,
        (select count(*) from leave_requests where status = 'approved' and app.today() between starts_on and ends_on) on_leave, (select count(*) from visitors where signed_out_at is null) visitors, (select count(*) from applications where status in ('received', 'reviewing')) applications`);
    }
    if (ctx.can('finance.read')) out.finance = await tx.one(`select coalesce(sum(total_minor), 0)::bigint billed, coalesce(sum(paid_minor), 0)::bigint collected, coalesce(sum(balance_minor), 0)::bigint outstanding, coalesce(sum(balance_minor) filter (where due_on < app.today()), 0)::bigint overdue from invoice_balances where voided_at is null`);
    // Things waiting for this person, each linking to where it is dealt with.
    const todo: { label: string; count: number; link: string }[] = [];
    const add = async (show: boolean, [one, many]: [string, string], link: string, sql: string) => { if (show) { const { n } = await tx.one(sql); if (n) todo.push({ label: n === 1 ? one : many, count: n, link }); } };
    await add(ctx.can('learning.teach', 'learning.manage_all'), ['piece of work to mark', 'pieces of work to mark'], '/courses', `select count(*) n from submissions s join assignments a on a.school_id = s.school_id and a.id = s.assignment_id join courses c on c.school_id = a.school_id and c.id = a.course_id where s.submitted_at is not null and s.graded_at is null and c.teacher_id = app.my_staff_id()`);
    await add(ctx.can('attendance.take'), ['register not taken today', 'registers not taken today'], '/attendance', `select count(*) n from classes c join academic_years y on y.school_id = c.school_id and y.id = c.academic_year_id and y.is_current where c.class_teacher_id = app.my_staff_id() and not exists (select 1 from attendance_registers r where r.school_id = c.school_id and r.class_id = c.id and r.on_date = app.today())`);
    await add(ctx.can('leave.approve'), ['leave request to decide', 'leave requests to decide'], '/leave', `select count(*) n from leave_requests where status = 'pending' and staff_id is distinct from app.my_staff_id()`);
    await add(ctx.can('finance.approve'), ['expense to decide', 'expenses to decide'], '/finance?tab=expenses', `select count(*) n from expenses where status = 'pending' and requested_by is distinct from app.user_id()`);
    await add(ctx.can('admissions.manage'), ['application waiting', 'applications waiting'], '/admissions', `select count(*) n from applications where status = 'received'`);
    await add(ctx.can('library.manage'), ['book overdue', 'books overdue'], '/library?tab=loans', 'select count(*) n from loans where returned_on is null and due_on < app.today()');
    await add(ctx.can('safeguarding.manage'), ['open safeguarding case', 'open safeguarding cases'], '/safeguarding', `select count(*) n from safeguarding_concerns where status = 'open'`);
    out.todo = todo;
    const own = await tx.q(`select s.id, s.first_name, s.last_name, s.user_id is not distinct from app.user_id() as is_me, c.name as class_name, (select count(*) from attendance_marks m where m.school_id = s.school_id and m.student_id = s.id) as marked, (select count(*) from attendance_marks m where m.school_id = s.school_id and m.student_id = s.id and m.status in ('present', 'late')) as attended,
        (select m.status from attendance_marks m join attendance_registers r on r.school_id = m.school_id and r.id = m.register_id where m.school_id = s.school_id and m.student_id = s.id and r.on_date = app.today() order by r.taken_at desc limit 1) as today_status, (select coalesce(sum(balance_minor), 0)::bigint from invoice_balances i where i.school_id = s.school_id and i.student_id = s.id and i.voided_at is null) as balance_minor
      from students s left join classes c on c.school_id = s.school_id and c.id = s.class_id where s.id in (select app.own_student_ids()) order by s.first_name`);
    if (own.length) {
      out.students = own;
      out.due = await tx.q(`select a.id, a.title, a.due_at, s.name as subject, st.id as student_id, st.first_name from assignments a join courses c on c.school_id = a.school_id and c.id = a.course_id join subjects s on s.school_id = c.school_id and s.id = c.subject_id join students st on st.school_id = c.school_id and st.class_id = c.class_id
        where st.id = any($1) and a.status = 'published' and (a.due_at is null or a.due_at > now() - interval '14 days') and not exists (select 1 from submissions b where b.school_id = a.school_id and b.assignment_id = a.id and b.student_id = st.id and b.submitted_at is not null) order by a.due_at nulls last limit 12`, [own.map((s) => s.id)]);
    }
    return out;
  });
}
