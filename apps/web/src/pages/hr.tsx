import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import type { Row } from '../lib/api.ts';
import { date, label } from '../lib/format.ts';
import { useAct, useGet, useSchool } from '../lib/session.tsx';
import { FormModal, type Field } from '../ui/form.tsx';
import { Badge, Button, Empty, Link, Load, PageHead, Pager, Panel, Search, Select, Stats, Table, useFilters, useGo } from '../ui/kit.tsx';
import { Decide } from './finance.tsx';
import { InviteButton } from './people.tsx';

const TYPES: [string, string][] = [['full_time', 'Full time'], ['part_time', 'Part time'], ['contract', 'Contract'], ['volunteer', 'Volunteer']], ST: Record<string, any> = { active: 'good', on_leave: 'info', left: undefined };
const staffFields = (editing: boolean): Field[] => [
  { name: 'full_name', label: 'Full name', required: true }, { name: 'job_title', label: 'Job title', required: true, half: true }, { name: 'department', label: 'Department', half: true }, { name: 'email', label: 'Email', type: 'email', half: true, hint: 'Needed to invite them to ELIMUVEX' }, { name: 'phone', label: 'Phone', type: 'tel', half: true },
  { name: 'employment_type', label: 'Employment', type: 'select', required: true, options: TYPES, half: true }, { name: 'staff_no', label: 'Staff number', half: true, hint: editing ? undefined : 'Leave blank to give the next one' }, { name: 'hired_on', label: 'Started on', type: 'date', half: true }, { name: 'national_id', label: 'National ID or passport', half: true, hint: 'Stored encrypted. Only HR can read it.' },
  ...(editing ? [{ name: 'status', label: 'Status', type: 'select', required: true, options: [['active', 'Working'], ['on_leave', 'On long leave'], ['left', 'Has left']], half: true, hint: 'Marking someone as having left stops their access at once.' }, { name: 'left_on', label: 'Last day', type: 'date', half: true, show: (v) => v.status === 'left' }] as Field[] : []),
];
export function Staff() {
  const { can } = useSchool(), { f, set, query } = useFilters({ status: 'all' }), q = useGet(`/staff${query('q', 'status')}`, { keep: true }), { send } = useAct(), go = useGo(), [open, setOpen] = useState(false);
  return <div className="stack"><PageHead title="Staff">{can('staff.write') && <Button kind="main" icon={<Plus size={17} />} onClick={() => setOpen(true)}>Add staff member</Button>}</PageHead>
    <Panel flush><header><Search label="Name, job or department" value={f('q')} onChange={(v) => set('q', v)} /><Select label="Status" value={f('status')} onChange={(v) => set('status', v)} options={[['all', 'Everyone'], ['active', 'Working'], ['on_leave', 'On long leave'], ['left', 'Has left']]} /></header>
      <Load q={q}>{(d) => <><Table caption="Staff" rows={d.items} to={(s) => `/staff/${s.id}`} empty={<Empty title={f('q') ? 'Nobody matches' : 'No staff yet'} />} cols={[{ h: 'Name', cell: (s) => s.full_name }, { h: 'Job', cell: (s) => s.job_title }, { h: 'Department', cell: (s) => s.department }, { h: 'Phone', cell: (s) => s.phone }, { h: 'Status', cell: (s) => <Badge kind={ST[s.status]}>{s.status === 'active' ? 'Working' : label(s.status)}</Badge> }, { h: 'Sign-in', cell: (s) => (s.has_login ? 'Yes' : <span className="muted">Not yet</span>) }]} /><Pager d={d} set={(p) => set('page', String(p))} /></>}</Load></Panel>
    {open && <FormModal title="Add staff member" fields={staffFields(false)} initial={{ employment_type: 'full_time' }} onClose={() => setOpen(false)} submit={async (b) => { const s = await send('POST', '/staff', b, 'Staff member added'); go(`/staff/${s.id}`); }} />}</div>;
}
export function StaffMember() {
  const { id = '' } = useParams(), { can } = useSchool(), q = useGet(`/staff/${id}`), { send } = useAct(), [edit, setEdit] = useState(false);
  return <Load q={q}>{(s) => <div className="stack"><PageHead back={['/staff', 'Staff']} title={s.full_name} note={[s.job_title, s.department].filter(Boolean).join(', ')}>{can('users.manage') && !s.user_id && s.email && s.status !== 'left' && <InviteButton person={s} type="staff" role={/teach|tutor|lectur/i.test(s.job_title) ? 'teacher' : undefined} />}{can('staff.write') && <Button onClick={() => setEdit(true)}>Edit</Button>}</PageHead>
    {!s.user_id && s.status !== 'left' && <p className="notice info">{s.full_name} cannot sign in yet. {s.email ? 'Invite them to give them access.' : 'Add their email, then invite them.'}</p>}
    <div className="split"><div className="stack"><Panel title="Courses" flush>{s.courses.length ? <ul className="list">{s.courses.map((c: Row) => <li key={c.id}><Link to={`/courses/${c.id}`}><b className="grow">{c.subject}</b>{c.class_name}</Link></li>)}</ul> : <Empty title="No courses assigned" />}</Panel>
      <Panel title="Leave" flush><LeaveTable rows={s.leave} /></Panel></div>
      <Panel title="Details"><dl className="dl"><dt>Status</dt><dd><Badge kind={ST[s.status]}>{s.status === 'active' ? 'Working' : label(s.status)}</Badge></dd><dt>Staff no.</dt><dd className="code">{s.staff_no}</dd><dt>Employment</dt><dd>{label(s.employment_type)}</dd><dt>Started</dt><dd>{date(s.hired_on)}</dd>{s.left_on && <><dt>Left</dt><dd>{date(s.left_on)}</dd></>}<dt>Phone</dt><dd>{s.phone ? <a href={`tel:${s.phone}`}>{s.phone}</a> : '–'}</dd><dt>Email</dt><dd>{s.email ? <a href={`mailto:${s.email}`}>{s.email}</a> : '–'}</dd>{can('staff.write') && <><dt>National ID</dt><dd className="code">{s.national_id ?? '–'}</dd></>}</dl></Panel></div>
    {edit && <FormModal title={`Edit ${s.full_name}`} fields={staffFields(true)} initial={s} onClose={() => setEdit(false)} submit={(b) => send('PUT', `/staff/${id}`, b, 'Saved')} />}</div>}</Load>;
}
const LEAVE: Record<string, any> = { pending: 'warn', approved: 'good', declined: 'bad', cancelled: undefined };
const LeaveTable = ({ rows, who, actions }: { rows: Row[]; who?: boolean; actions?: (l: Row) => React.ReactNode }) => <Table caption="Leave" rows={rows} empty={<Empty title="No leave requests" />} cols={[...(who ? [{ h: 'Who', cell: (l: Row) => l.full_name }] : []), { h: 'Type', cell: (l) => l.leave_type }, { h: 'Dates', cell: (l) => (l.starts_on === l.ends_on ? date(l.starts_on) : `${date(l.starts_on, { day: 'numeric', month: 'short' })} to ${date(l.ends_on)}`) }, { h: 'Working days', r: true, cell: (l) => l.days }, { h: 'Status', cell: (l) => <><Badge kind={LEAVE[l.status]}>{l.status === 'pending' ? 'Waiting' : label(l.status)}</Badge>{l.decision_note && <span className="muted small" style={{ display: 'block' }}>{l.decision_note}</span>}</> }, ...(actions ? [{ h: '', r: true, cell: actions }] : [])]} />;
export function Leave() {
  const { can, me } = useSchool(), q = useGet('/leave'), { send, tap } = useAct(), [open, setOpen] = useState<string | Row>('');
  return <div className="stack"><PageHead title="Leave">{can('leave.approve') && <Button onClick={() => setOpen('types')}>Leave types</Button>}{me.staff && <Button kind="main" onClick={() => setOpen('ask')}>Ask for leave</Button>}</PageHead>
    <Load q={q}>{(d) => { const mine = d.requests.filter((l: Row) => l.mine), others = d.requests.filter((l: Row) => !l.mine); return <>
      {me.staff && <Stats items={d.balances.map((b: Row) => ({ label: `${b.name} left, of ${b.days_per_year} days`, value: b.remaining }))} />}
      {!!others.length && <Panel title="Everyone’s leave" flush><LeaveTable who rows={others} actions={(l) => (l.status === 'pending' && can('leave.approve') ? <Button sm onClick={() => setOpen(l)}>Decide</Button> : null)} /></Panel>}
      {me.staff && <Panel title="Your leave" flush><LeaveTable rows={mine} actions={(l) => (l.status === 'pending' ? <Button sm run={() => tap('POST', `/leave/${l.id}/cancel`, undefined, 'Request cancelled')}>Cancel</Button> : null)} /></Panel>}
      {!me.staff && !others.length && <Panel><Empty title="No leave requests">Your account is not linked to a staff record, so you cannot ask for leave here.</Empty></Panel>}
      {open === 'ask' && <FormModal title="Ask for leave" action="Send request" onClose={() => setOpen('')} fields={[{ name: 'leave_type_id', label: 'Type', type: 'select', required: true, options: d.balances.map((b: Row) => [b.id, `${b.name}, ${b.remaining} days left`]) }, { name: 'starts_on', label: 'First day', type: 'date', required: true, half: true }, { name: 'ends_on', label: 'Last day', type: 'date', required: true, half: true, hint: 'Weekends are not counted' }, { name: 'reason', label: 'Reason', type: 'textarea' }]} submit={(b) => send('POST', '/leave', b, 'Request sent')} />}
      {open === 'types' && <LeaveTypes onClose={() => setOpen('')} />}
      {typeof open === 'object' && <Decide title={`${open.full_name}: ${open.leave_type}`} path={`/leave/${open.id}/decide`} onClose={() => setOpen('')}><dl className="dl" style={{ marginBottom: 16 }}><dt>Dates</dt><dd>{date(open.starts_on)} to {date(open.ends_on)}, {open.days} working days</dd><dt>Reason</dt><dd className="pre">{open.reason ?? 'None given'}</dd></dl></Decide>}</>; }}</Load></div>;
}
function LeaveTypes({ onClose }: { onClose: () => void }) {
  const types = useGet<Row[]>('/leave-types').data ?? [], { send } = useAct(), [at, setAt] = useState('new'), t = types.find((x) => x.id === at);
  return <FormModal key={at} title="Leave types" onClose={onClose} initial={t ?? {}} intro={<Select label="Leave type" value={at} onChange={setAt} options={[['new', 'Add a new type'], ...types.map((x) => [x.id, x.name] as [string, string])]} />} fields={[{ name: 'name', label: 'Name', required: true, half: true }, { name: 'days_per_year', label: 'Working days a year', type: 'number', min: 0, max: 366, required: true, half: true }]} submit={(b) => send(t ? 'PUT' : 'POST', t ? `/leave-types/${t.id}` : '/leave-types', b, 'Leave type saved')} />;
}
