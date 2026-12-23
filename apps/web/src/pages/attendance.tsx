import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import type { Row } from '../lib/api.ts';
import { date, label, name, percent, time } from '../lib/format.ts';
import { useAct, useGet, useSchool } from '../lib/session.tsx';
import { Badge, Button, Empty, Link, Load, PageHead, Panel, Segmented, Table, Tabs, useFilters } from '../ui/kit.tsx';

const MARKS: [string, string, string][] = [['present', 'Present', 's-present'], ['late', 'Late', 's-late'], ['absent', 'Absent', 's-absent'], ['excused', 'Excused', 's-excused']];
const DayPick = ({ value, max, onChange }: { value: string; max: string; onChange: (v: string) => void }) => <input className="in short" type="date" aria-label="Date" value={value} max={max} onChange={(e) => e.target.value && onChange(e.target.value)} />;

export function Attendance() {
  const { can, today } = useSchool(), pupils = can('attendance.take', 'attendance.manage', 'leadership.dashboard'), staff = can('staff.read', 'staff.write');
  const { f, set } = useFilters({ tab: pupils ? 'students' : 'staff', on_date: today });
  const q = useGet<Row[]>(pupils && f('tab') === 'students' ? `/attendance/day?on_date=${f('on_date')}` : null), take = can('attendance.take', 'attendance.manage');
  return <div className="stack"><PageHead title="Attendance" note={date(f('on_date'), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}><DayPick value={f('on_date')} max={today} onChange={(v) => set('on_date', v)} /></PageHead>
    {pupils && staff && <Tabs tabs={[['students', 'Class registers'], ['staff', 'Staff']]} value={f('tab')} onChange={(v) => set('tab', v)} />}
    {f('tab') === 'students' ? <Panel flush><Load q={q}>{(l) => <Table caption="Class registers" rows={l.map((r): Row => ({ ...r, id: `${r.class_id}${r.session}` }))} to={take ? (r) => `/attendance/${r.class_id}?on_date=${f('on_date')}${r.session && r.session !== 'day' ? `&session=${r.session}` : ''}` : undefined} empty={<Empty title="No classes to show">{can('attendance.manage') ? 'Add classes in Academic setup first.' : 'You will see the classes you teach here.'}</Empty>}
      cols={[{ h: 'Class', cell: (r) => r.class_name + (r.session && r.session !== 'day' ? ` (${r.session.toUpperCase()})` : '') }, { h: 'Register', cell: (r) => (r.taken_at ? <Badge kind="good">Taken {time(r.taken_at)}</Badge> : r.enrolled ? <Badge kind="warn">Not taken</Badge> : <Badge>No students</Badge>) }, { h: 'In school', r: true, cell: (r) => (r.taken_at ? `${r.present + r.late} of ${r.present + r.late + r.absent + r.excused}` : `${r.enrolled} enrolled`) }, { h: 'Absent', r: true, cell: (r) => (r.taken_at ? r.absent : '') }, { h: 'Late', r: true, cell: (r) => (r.taken_at ? r.late : '') }, { h: 'Taken by', cell: (r) => r.taken_by }]} />}</Load></Panel> : <StaffDay key={f('on_date')} day={f('on_date')} />}</div>;
}

export function Register() {
  const { classId = '' } = useParams(), { today, can } = useSchool(), { f, set } = useFilters({ on_date: today, session: 'day' }), { keep } = useAct();
  const key = `class_id=${classId}&on_date=${f('on_date')}&session=${f('session')}`, q = useGet(`/attendance/register?${key}`), cls = useGet('/academics').data?.classes.find((c: Row) => c.id === classId);
  const [marks, setMarks] = useState<Record<string, { status: string; note: string }>>({}), [dirty, setDirty] = useState(false);
  // Fill from the server only when the register being shown changes, so a refresh never wipes marks being typed.
  const loaded = q.data ? `${key}:${q.data.register?.taken_at ?? ''}` : '';
  useEffect(() => { if (q.data && !dirty) setMarks(Object.fromEntries(q.data.students.filter((s: Row) => s.status || s.scanned_in_at).map((s: Row) => [s.id, { status: s.status ?? 'present', note: s.note ?? '' }]))); }, [loaded]);
  useEffect(() => { const h = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); }; addEventListener('beforeunload', h); return () => removeEventListener('beforeunload', h); }, [dirty]);
  const mark = (id: string, p: Partial<{ status: string; note: string }>) => { setDirty(true); setMarks((m) => ({ ...m, [id]: { status: m[id]?.status ?? 'present', note: m[id]?.note ?? '', ...p } })); };
  const students: Row[] = q.data?.students ?? [], left = students.filter((s) => !marks[s.id]).length;
  const count = useMemo(() => Object.values(marks).reduce((n, m) => ({ ...n, [m.status]: (n[m.status] ?? 0) + 1 }), {} as Record<string, number>), [marks]);
  const move = (k: string, v: string) => { if (dirty && !confirm('Leave this register without saving?')) return; setDirty(false); setMarks({}); set(k, v); };
  return <div className="stack"><PageHead back={[`/attendance?on_date=${f('on_date')}`, 'All registers']} title={cls ? `${cls.name} register` : 'Register'} note={date(f('on_date'), { weekday: 'long', day: 'numeric', month: 'long' })}><Segmented name="session" label="Session" value={f('session')} onChange={(v) => move('session', v)} options={[['day', 'All day'], ['am', 'Morning'], ['pm', 'Afternoon']]} /><DayPick value={f('on_date')} max={today} onChange={(v) => move('on_date', v)} /></PageHead>
    <Load q={q}>{(d) => (!students.length ? <Panel><Empty title="No students in this class">{can('students.write') ? 'Add students and put them in this class first.' : undefined}</Empty></Panel> : <Panel flush title={d.register ? `Taken at ${time(d.register.taken_at)}${d.register.taken_by ? ` by ${d.register.taken_by}` : ''}` : 'Not taken yet'} actions={<Button sm onClick={() => { setDirty(true); setMarks((m) => Object.fromEntries(students.map((s) => [s.id, m[s.id] ?? { status: 'present', note: '' }]))); }} disabled={!left}>Mark the rest present</Button>}>
      <ol className="reg">{students.map((s) => <li key={s.id}><div className="grow" style={{ minWidth: 150 }}><b>{name(s)}</b><p className="muted small">{s.scanned_in_at ? `Scanned in at ${time(s.scanned_in_at)}` : s.admission_no}</p></div>{marks[s.id] && marks[s.id].status !== 'present' && <input className="in short" style={{ flex: '1 1 160px', maxWidth: 240 }} aria-label={`Note for ${name(s)}`} placeholder="Reason or note" maxLength={200} value={marks[s.id].note} onChange={(e) => mark(s.id, { note: e.target.value })} />}<Segmented name={`m-${s.id}`} label={`Attendance for ${name(s)}`} value={marks[s.id]?.status ?? ''} onChange={(v) => mark(s.id, { status: v })} options={MARKS} /></li>)}</ol>
      <div className="savebar"><span className="num">{left ? `${left} still to mark` : MARKS.filter((m) => count[m[0]]).map((m) => `${count[m[0]]} ${m[1].toLowerCase()}`).join(', ')}</span><Button kind="main" disabled={!!left || !dirty} run={async () => { const r = await keep('PUT', '/attendance/register', { class_id: classId, on_date: f('on_date'), session: f('session'), marks: students.map((s) => ({ student_id: s.id, status: marks[s.id].status, note: marks[s.id].note || null })) }, `${cls?.name ?? 'Class'} register, ${date(f('on_date'))}`, 'Register saved'); if (r) setDirty(false); }}>Save register</Button></div></Panel>)}</Load></div>;
}

function StaffDay({ day }: { day: string }) {
  const { can } = useSchool(), { tap } = useAct(), q = useGet<Row[]>(`/staff-attendance?on_date=${day}`), [marks, setMarks] = useState<Record<string, string>>({}), edit = can('staff.write');
  const at = (s: Row) => marks[s.id] ?? s.status ?? '';
  return <Panel flush title="Staff"><Load q={q}>{(l) => (l.length ? <><ol className="reg">{l.map((s) => <li key={s.id}><div className="grow"><b>{s.full_name}</b><p className="muted small">{s.job_title}</p></div>{edit ? <Segmented name={`s-${s.id}`} label={`Attendance for ${s.full_name}`} value={at(s)} onChange={(v) => setMarks((m) => ({ ...m, [s.id]: v }))} options={[['present', 'In', 's-present'], ['late', 'Late', 's-late'], ['absent', 'Absent', 's-absent'], ['on_leave', 'Leave', 's-on_leave']]} /> : s.status ? <Badge>{label(s.status)}</Badge> : <span className="muted">Not recorded</span>}</li>)}</ol>
    {edit && <div className="savebar"><span>{percent(l.filter((s) => ['present', 'late'].includes(at(s))).length, l.length)} in</span><div className="row"><Button onClick={() => setMarks(Object.fromEntries(l.filter((s) => !at(s)).map((s) => [s.id, 'present']).concat(Object.entries(marks))))}>Mark the rest in</Button><Button kind="main" disabled={!l.some((s) => at(s) && (marks[s.id] || !s.recorded))} run={async () => { if (await tap('PUT', '/staff-attendance', { on_date: day, marks: l.filter((s) => at(s)).map((s) => ({ staff_id: s.id, status: at(s) })) }, 'Staff attendance saved')) setMarks({}); }}>Save</Button></div></div>}</> : <Empty title="No staff records yet" action={<Link to="/staff" className="btn">Add staff</Link>} />)}</Load></Panel>;
}
