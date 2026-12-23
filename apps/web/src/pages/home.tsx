import { useEffect, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import type { Row } from '../lib/api.ts';
import { clock, date, dateTime, localParts, money, moneyBig, percent } from '../lib/format.ts';
import { useGet, useSchool } from '../lib/session.tsx';
import { Badge, Empty, Link, Load, PageHead, Panel, Stats } from '../ui/kit.tsx';

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** The school day drawn to scale: each block is as wide as the period is long. */
export function DayStrip({ periods, lessons, live = true }: { periods: Row[]; lessons: Row[]; live?: boolean }) {
  const [now, setNow] = useState(() => localParts(new Date().toISOString()).slice(11));
  useEffect(() => { const t = setInterval(() => setNow(localParts(new Date().toISOString()).slice(11)), 30_000); return () => clearInterval(t); }, []);
  return <ol className="day">{periods.map((p) => {
    const mine = lessons.filter((l) => l.period_id === p.id), state = !live ? '' : now >= p.ends_at ? 'done' : now >= p.starts_at ? 'now' : '';
    const style = { '--w': mins(p.ends_at) - mins(p.starts_at) } as any, cls = `p ${p.is_break ? 'break' : mine.length ? '' : 'free'} ${state}`;
    const inner = <><time>{clock(p.starts_at)}</time>{p.is_break ? <span>{p.name}</span> : mine.length ? mine.map((l) => <span key={l.id} style={{ display: 'block' }}><b>{l.subject}</b>{l.class_name}{l.room ? `, ${l.room}` : ''}</span>) : <span>Free</span>}</>;
    return <li key={p.id} style={{ display: 'contents' }}>{mine.length === 1 ? <Link to={`/courses/${mine[0].course_id}`} className={cls} style={style}>{inner}</Link> : <div className={cls} style={style}>{inner}</div>}</li>;
  })}</ol>;
}

/** What a new school still has to do, worked out from its real data. */
export function useSetupSteps() {
  const { can } = useSchool(), show = can('academics.manage');
  const a = useGet(show ? '/academics' : null).data, courses = useGet<Row[]>(show ? '/courses' : null).data, students = useGet(can('students.write') ? '/students?size=1' : null).data;
  if (!a || !courses) return null;
  return [
    { label: 'Add this academic year and its terms', done: a.years.some((y: Row) => y.is_current) && !!a.terms.length, to: '/setup' },
    { label: 'Add grade levels and classes', done: a.classes.some((c: Row) => c.is_current), to: '/setup?tab=classes' },
    { label: 'Add subjects', done: !!a.subjects.length, to: '/setup?tab=subjects' },
    { label: 'Add your teachers and other staff', done: a.classes.some((c: Row) => c.class_teacher_id) || courses.some((c) => c.teacher_id), to: '/staff' },
    { label: 'Give each class its subjects and teachers', done: !!courses.length, to: '/setup?tab=courses' },
    { label: 'Set the times of the school day', done: !!a.periods.length, to: '/setup?tab=periods' },
    ...(students ? [{ label: 'Add students', done: students.total > 0, to: '/students' }] : []),
  ];
}
const TODAY: Record<string, [string, any]> = { present: ['In school today', 'good'], late: ['Arrived late today', 'warn'], absent: ['Marked absent today', 'bad'], excused: ['Excused today', 'info'] };

export function Home() {
  const q = useGet('/home', { every: 120_000 }), { can, isStaff } = useSchool(), steps = useSetupSteps();
  const waiting = steps?.filter((s) => !s.done) ?? [];
  return <Load q={q} rows={8}>{(d) => {
    const taken = d.registers?.filter((r: Row) => r.taken).length;
    return <div className="stack"><PageHead title={date(d.today, { weekday: 'long', day: 'numeric', month: 'long' })} />
      {steps && !!waiting.length && <Panel title={`Getting your school ready: ${steps.length - waiting.length} of ${steps.length} done`} flush><ol className="list">{steps.map((s) => <li key={s.label}><Link to={s.to}>{s.done ? <Check size={18} color="var(--good)" aria-label="Done" /> : <span className="avatar" style={{ width: 20, height: 20 }} aria-hidden />}<span className={`grow ${s.done ? 'muted' : ''}`}>{s.label}</span>{!s.done && <ChevronRight size={17} aria-hidden />}</Link></li>)}</ol></Panel>}
      {!!d.periods.length && (d.lessons.length > 0 || !isStaff || can('learning.teach') && !can('academics.manage')) && <Panel title={d.lessons.length ? (isStaff ? 'Your lessons today' : 'Lessons today') : 'No lessons for you today'} actions={<Link to="/timetable" className="small">Whole week</Link>} flush>{d.lessons.length ? <DayStrip periods={d.periods} lessons={d.lessons} /> : null}</Panel>}
      {d.students?.map((s: Row) => { const t = TODAY[s.today_status]; return <Panel key={s.id} title={<Link to={`/students/${s.id}`}>{s.is_me ? 'Your record' : `${s.first_name} ${s.last_name}`}</Link>} actions={t ? <Badge kind={t[1]}>{t[0]}</Badge> : <Badge>No register yet today</Badge>}><div className="row" style={{ gap: 24 }}><span><b>{s.class_name ?? 'No class yet'}</b></span><span>{percent(s.attended, s.marked)} attendance</span>{s.balance_minor !== undefined && (s.balance_minor > 0 ? <Link to="/finance">{money(s.balance_minor)} to pay</Link> : <span className="muted">No fees owing</span>)}</div></Panel>; })}
      <div className="split"><div className="stack">
        {!!d.todo.length && <Panel title="Waiting for you" flush><ul className="list">{d.todo.map((t: Row) => <li key={t.link + t.label}><Link to={t.link}><b className="num" style={{ minWidth: 28 }}>{t.count}</b><span className="grow">{t.label}</span><ChevronRight size={17} aria-hidden /></Link></li>)}</ul></Panel>}
        {!!d.due?.length && <Panel title="Work to hand in" flush><ul className="list">{d.due.map((a: Row) => { const late = a.due_at && Date.parse(a.due_at) < Date.now(); return <li key={a.id + a.student_id}><Link to={`/assignments/${a.id}`}><span className="grow"><b>{a.title}</b><span className="muted small" style={{ display: 'block' }}>{a.subject}{d.students.length > 1 ? `, ${a.first_name}` : ''}</span></span>{a.due_at ? <span className={late ? 'badge bad' : 'small'}>{late ? 'Overdue since ' : 'Due '}{dateTime(a.due_at)}</span> : <span className="muted small">No due date</span>}</Link></li>; })}</ul></Panel>}
        {!!d.registers?.length && <Panel title={`Registers: ${taken} of ${d.registers.length} taken`} actions={<Link to="/attendance" className="small">All registers</Link>}><div className="wall">{d.registers.map((r: Row) => { const share = r.marked ? (r.attended / r.marked) * 100 : 0; return <Link key={r.class_id} to={can('attendance.manage') ? `/attendance/${r.class_id}` : '/attendance'} className={r.taken ? '' : 'waiting'}>{r.taken && <span className="fill" style={{ height: `${share}%` }} aria-hidden />}<b>{r.class_name}</b><span>{r.taken ? `${r.attended} of ${r.marked} in` : r.enrolled ? 'Not taken' : 'No students'}</span></Link>; })}</div></Panel>}
        {d.trend?.length > 1 && <Panel title="Attendance over four weeks"><div className="trend" role="img" aria-label={d.trend.map((t: Row) => `${date(t.on_date)}: ${percent(t.attended, t.total)}`).join('; ')}>{d.trend.map((t: Row) => <i key={t.on_date} style={{ height: `${(t.attended / t.total) * 100}%` }} title={`${date(t.on_date)}: ${percent(t.attended, t.total)}`} />)}</div><div className="row between muted small" style={{ marginTop: 6 }}><span>{date(d.trend[0].on_date)}</span><span>Latest {percent(d.trend.at(-1).attended, d.trend.at(-1).total)}</span></div></Panel>}
        <Panel title="Notices" actions={<Link to="/announcements" className="small">All notices</Link>} flush>{d.announcements.length ? <ul className="list">{d.announcements.map((a: Row) => <li key={a.id}><Link to="/announcements"><span className="grow"><b>{a.title}</b><span className="muted small" style={{ display: 'block' }}>{a.body.slice(0, 130)}{a.body.length > 130 ? '…' : ''}</span></span></Link></li>)}</ul> : <Empty title="No notices" />}</Panel>
      </div><div className="stack">
        {d.school && <Stats items={[{ label: 'Students', value: d.school.students, to: '/students' }, { label: 'Staff', value: d.school.staff, ...(can('staff.read') ? { to: '/staff' } : {}) }, { label: 'On leave today', value: d.school.on_leave, ...(can('staff.read', 'leave.approve') ? { to: '/leave' } : {}) }, { label: 'Visitors on site', value: d.school.visitors, ...(can('visitors.manage') ? { to: '/visitors' } : {}) }]} />}
        {d.finance && <Stats money items={[{ label: 'Fees collected', value: moneyBig(d.finance.collected), to: '/finance' }, { label: 'Outstanding', value: moneyBig(d.finance.outstanding), to: '/finance?tab=invoices' }, { label: 'Overdue', value: moneyBig(d.finance.overdue), to: '/finance?tab=invoices&state=overdue', bad: d.finance.overdue > 0 }]} />}
        <Panel title="Coming up" actions={<Link to="/calendar" className="small">Calendar</Link>} flush>{d.events.length ? <ul className="list">{d.events.map((e: Row) => <li key={e.id}><div className="item"><div><b>{e.title}</b><p className="muted small">{dateTime(e.starts_at)}{e.location ? `, ${e.location}` : ''}</p></div></div></li>)}</ul> : <Empty title="Nothing planned" />}</Panel>
      </div></div></div>;
  }}</Load>;
}
