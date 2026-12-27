import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { APPLICATION_STATUSES, GENDERS } from '@elimuvex/shared';
import type { Row } from '../lib/api.ts';
import { ago, date, dateTime, label, money, name, percent } from '../lib/format.ts';
import { WEB_ORIGIN } from '../lib/native.ts';
import { useAct, useGet, useSchool } from '../lib/session.tsx';
import { FileList, UploadButton } from '../ui/files.tsx';
import { FormModal, type Field } from '../ui/form.tsx';
import { Avatar, Badge, Button, Confirm, Empty, Link, Load, Modal, PageHead, Pager, Panel, Search, Select, Stats, Table, Tabs, useFilters, useGo } from '../ui/kit.tsx';
import { BehaviourList } from './campus.tsx';
import { STATE, STATE_LABEL } from './finance.tsx';

const genders = GENDERS.map((g) => [g, g === 'undisclosed' ? 'Not stated' : label(g)] as [string, string]);
export const classOptions = (classes: Row[] | undefined, onlyCurrent = true): [string, string][] => (classes ?? []).filter((c) => !onlyCurrent || c.is_current).map((c) => [c.id, c.is_current ? c.name : `${c.name} (${c.academic_year})`]);
const studentFields = (classes: [string, string][], editing: boolean): Field[] => [
  { name: 'first_name', label: 'First name', required: true, half: true }, { name: 'last_name', label: 'Last name', required: true, half: true }, { name: 'middle_name', label: 'Middle name', half: true },
  { name: 'admission_no', label: 'Admission number', half: true, hint: editing ? undefined : 'Leave blank to give the next one' },
  { name: 'class_id', label: 'Class', type: 'select', options: classes, none: 'No class yet', half: true }, { name: 'gender', label: 'Gender', type: 'select', options: genders, required: true, half: true }, { name: 'date_of_birth', label: 'Date of birth', type: 'date', half: true }, { name: 'enrolled_on', label: 'Enrolled on', type: 'date', half: true },
  { name: 'address', label: 'Home address' }, { name: 'previous_school', label: 'Previous school' },
  ...(editing ? [{ name: 'status', label: 'Status', type: 'select', options: [['active', 'Enrolled'], ['graduated', 'Graduated'], ['transferred', 'Transferred to another school'], ['withdrawn', 'Withdrawn']], required: true, hint: 'Anyone no longer enrolled is taken out of their class. Their records stay.' } as Field] : []),
];

export function Students() {
  const { can, isStaff, me } = useSchool(), { f, set, query } = useFilters({ status: 'active' }), { send } = useAct(), go = useGo(), [adding, setAdding] = useState(false);
  const a = useGet('/academics').data, q = useGet(`/students${query('q', 'class_id', 'status')}`, { keep: true });
  const classes = classOptions(a?.classes);
  return <div className="stack"><PageHead title={isStaff ? 'Students' : me.children.length ? (me.children.length === 1 ? 'My child' : 'My children') : 'My record'} note={isStaff && !can('students.read_all') ? 'Students in the classes you teach.' : undefined}>{can('students.write') && <Button kind="main" icon={<Plus size={17} />} onClick={() => setAdding(true)}>Add student</Button>}</PageHead>
    <Panel flush>{isStaff && <header><Search label="Name or admission number" value={f('q')} onChange={(v) => set('q', v)} /><div className="row"><Select label="Class" all="All classes" value={f('class_id')} onChange={(v) => set('class_id', v)} options={classes} /><Select label="Status" value={f('status')} onChange={(v) => set('status', v)} options={[['active', 'Enrolled'], ['graduated', 'Graduated'], ['transferred', 'Transferred'], ['withdrawn', 'Withdrawn'], ['all', 'Everyone']]} /></div></header>}
      <Load q={q}>{(d) => <><Table caption="Students" rows={d.items} to={(s) => `/students/${s.id}`} empty={<Empty title={f('q') || f('class_id') ? 'No students match' : 'No students yet'} action={can('students.write') && !f('q') ? <Button onClick={() => setAdding(true)}>Add the first student</Button> : undefined} />}
        cols={[{ h: 'Name', cell: (s) => name(s) }, { h: 'Admission no.', cell: (s) => <span className="code">{s.admission_no}</span> }, { h: 'Class', cell: (s) => s.class_name ?? 'No class' }, { h: 'Status', cell: (s) => <Badge kind={s.status === 'active' ? 'good' : undefined}>{s.status === 'active' ? 'Enrolled' : label(s.status)}</Badge> }]} /><Pager d={d} set={(p) => set('page', String(p))} /></>}</Load></Panel>
    {adding && <FormModal title="Add student" fields={studentFields(classes, false)} initial={{ gender: 'undisclosed', class_id: f('class_id') }} action="Add student" onClose={() => setAdding(false)} submit={async (b) => { const s = await send('POST', '/students', b, 'Student added'); go(`/students/${s.id}`); }} />}</div>;
}

const guardianFields: Field[] = [
  { name: 'full_name', label: 'Full name', required: true }, { name: 'relationship', label: 'Relationship', required: true, half: true, placeholder: 'Mother, father, aunt…' }, { name: 'phone', label: 'Phone', type: 'tel', half: true }, { name: 'email', label: 'Email', type: 'email', half: true, hint: 'Needed to invite them to ELIMUVEX' }, { name: 'occupation', label: 'Occupation', half: true }, { name: 'address', label: 'Address' },
  { name: 'is_primary', label: 'Main contact', type: 'checkbox', half: true }, { name: 'can_pickup', label: 'May collect the child from school', type: 'checkbox', half: true },
];
export function Student() {
  const { id = '' } = useParams(), { can, me } = useSchool(), { f, set } = useFilters({ tab: 'overview' }), { send, tap } = useAct();
  const q = useGet(`/students/${id}`), a = useGet(can('students.write') ? '/academics' : null).data, [open, setOpen] = useState(''), [login, setLogin] = useState<Row | null>(null);
  const own = me.student?.id === id || me.children.some((c) => c.id === id);
  return <Load q={q} rows={8}>{(s) => {
    const full = own || can('students.read_all') || s.my_class;
    const t = (show: boolean, k: string, l: string): [string, string][] => (show ? [[k, l]] : []), sees = s.sees_record;
    const tabs: [string, string][] = [['overview', 'Overview'], ...t(sees || can('attendance.manage'), 'attendance', 'Attendance'), ...t(sees && (own || can('behaviour.record')), 'behaviour', 'Behaviour'), ...t(sees || can('exams.manage', 'learning.manage_all'), 'results', 'Results'), ...t(own || can('finance.read'), 'fees', 'Fees'), ...t(can('health.read'), 'health', 'Health'), ...t(own || can('students.records', 'students.write'), 'documents', 'Documents')];
    const tab = tabs.some(([k]) => k === f('tab')) ? f('tab') : 'overview';
    return <div className="stack"><PageHead back={me.student?.id === id ? ['', 'Home'] : ['/students', 'Students']} title={name(s)} note={<>{s.class_name ?? 'No class'} · <span className="code">{s.admission_no}</span>{s.class_teacher ? ` · Class teacher ${s.class_teacher}` : ''}</>}>{s.status !== 'active' && <Badge kind="warn">{label(s.status)}</Badge>}{can('students.write') && <Button onClick={() => setOpen('edit')}>Edit</Button>}</PageHead>
      <Tabs tabs={tabs} value={tab} onChange={(v) => set('tab', v)} />
      {tab === 'overview' && <div className="split"><div className="stack">
        {full && <Panel title="Guardians" actions={can('students.write') && <><Button sm onClick={() => setOpen('link')}>Link existing</Button><Button sm onClick={() => setOpen('guardian')}>Add guardian</Button></>} flush>{s.guardians.length ? <ul className="list">{s.guardians.map((g: Row) => <li key={g.id}><div className="item" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}><Avatar name={g.full_name} /><div className="grow"><b>{g.full_name}</b> <span className="muted">{g.relationship}</span><p className="small">{g.phone && <a href={`tel:${g.phone}`}>{g.phone}</a>}{g.phone && g.email ? ' · ' : ''}{g.email && <a href={`mailto:${g.email}`}>{g.email}</a>}</p><div className="row" style={{ marginTop: 4 }}>{g.is_primary && <Badge>Main contact</Badge>}<Badge kind={g.can_pickup ? 'good' : 'bad'}>{g.can_pickup ? 'May collect' : 'May not collect'}</Badge>{g.has_login && <Badge>Uses ELIMUVEX</Badge>}</div></div>
          {can('students.write') && <Button sm onClick={() => setOpen(`g:${g.id}`)}>Edit</Button>}{can('users.manage') && !g.has_login && g.email && <InviteButton person={g} type="guardian" role="parent" />}</div></li>)}</ul> : <Empty title="No guardian recorded">Add at least one, so the school can reach the family.</Empty>}</Panel>}
        <Panel title="Class history" flush>{s.history.length ? <ul className="list">{s.history.map((h: Row, i: number) => <li key={i}><div className="item"><b className="grow">{h.class_name}</b><span className="muted small">{h.academic_year}: {date(h.from_date)} to {h.to_date ? date(h.to_date) : 'now'}</span></div></li>)}</ul> : <Empty title="Not placed in a class yet" />}</Panel></div>
        <div className="stack"><Panel title="Details"><dl className="dl">{full && <><dt>Born</dt><dd>{date(s.date_of_birth)}</dd></>}<dt>Gender</dt><dd>{genders.find((g) => g[0] === s.gender)?.[1]}</dd><dt>Level</dt><dd>{s.grade_level ?? '–'}</dd><dt>Enrolled</dt><dd>{date(s.enrolled_on)}</dd>{full && <><dt>Address</dt><dd>{s.address ?? '–'}</dd><dt>Came from</dt><dd>{s.previous_school ?? '–'}</dd></>}</dl></Panel>
          {can('users.manage') && <Panel title="Student sign-in"><p>{s.username ? <>Username <b className="code">{s.username}</b></> : s.user_id ? 'Signs in with their own email.' : 'This student cannot sign in yet.'}</p>{(!s.user_id || s.username) && <div style={{ marginTop: 10 }}><Button sm onClick={() => setOpen('login')}>{s.user_id ? 'Reset password' : 'Create sign-in'}</Button></div>}</Panel>}</div></div>}
      {tab === 'attendance' && <AttendanceTab id={id} />}
      {tab === 'behaviour' && <BehaviourList studentId={id} />}
      {tab === 'results' && <ResultsTab id={id} />}
      {tab === 'fees' && <FeesTab id={id} />}
      {tab === 'health' && can('health.read') && <Health id={id} />}
      {tab === 'documents' && <Documents id={id} />}
      {open === 'edit' && <FormModal title={`Edit ${name(s)}`} fields={studentFields(classOptions(a?.classes), true)} initial={s} onClose={() => setOpen('')} submit={(b) => send('PUT', `/students/${id}`, b, 'Saved')} />}
      {open === 'guardian' && <FormModal title="Add guardian" fields={guardianFields} initial={{ can_pickup: true, is_primary: !s.guardians.length }} onClose={() => setOpen('')} submit={(b) => send('POST', `/students/${id}/guardians`, b, 'Guardian added')} />}
      {open === 'link' && <LinkGuardian studentId={id} have={s.guardians.map((g: Row) => g.id)} onClose={() => setOpen('')} />}
      {s.guardians.filter((g: Row) => open === `g:${g.id}`).map((g: Row) => <FormModal key={g.id} title={`Edit ${g.full_name}`} fields={guardianFields} initial={g} onClose={() => setOpen('')} intro={<div className="row between"><span className="muted small">Changes apply to every child this person is linked to.</span><Button sm kind="bad" sure run={async () => { if (await tap('DELETE', `/students/${id}/guardians/${g.id}`, undefined, 'Guardian removed from this student')) setOpen(''); }}>Remove from {s.first_name}</Button></div>} submit={(b) => send('PUT', `/students/${id}/guardians/${g.id}`, b, 'Saved')} />)}
      {open === 'login' && <Confirm title={s.user_id ? 'Reset password' : 'Create sign-in'} action={s.user_id ? 'Reset password' : 'Create sign-in'} onClose={() => setOpen('')} onYes={async () => { const r = await tap('POST', `/students/${id}/login`); if (r) setLogin(r); return r; }}>You will get a temporary password to hand to {s.first_name}. They must choose their own the first time they sign in{s.user_id ? ', and they will be signed out everywhere now' : ''}.</Confirm>}
      {login && <Modal title="Give these to the student" onClose={() => setLogin(null)} footer={<Button kind="main" onClick={() => setLogin(null)}>Done</Button>}><dl className="dl"><dt>Username</dt><dd className="code strong">{login.username}</dd><dt>Temporary password</dt><dd className="code strong">{login.temporary_password}</dd></dl><p className="muted small" style={{ marginTop: 14 }}>This password is not stored where anyone can read it, so it will not be shown again.</p></Modal>}
    </div>;
  }}</Load>;
}
/** Invite someone whose record already exists, with the right role and the record linked. */
export function InviteButton({ person, type, role }: { person: Row; type: 'guardian' | 'staff'; role?: string }) {
  const { send } = useAct(), roles = useGet<Row[]>('/roles').data, [open, setOpen] = useState(false), [sent, setSent] = useState<Row | null>(null);
  const preset = roles?.find((r) => r.key === role);
  return <><Button sm disabled={!roles} onClick={() => setOpen(true)}>Invite</Button>
    {open && <FormModal title={`Invite ${person.full_name}`} action="Create invitation" onClose={() => setOpen(false)} initial={{ email: person.email, role_ids: preset ? [preset.id] : [] }} fields={[{ name: 'email', label: 'Email', type: 'email', required: true }, { name: 'role_ids', label: 'Role', type: 'checks', required: true, options: (roles ?? []).filter((r) => (type === 'guardian' ? r.key === 'parent' : r.key !== 'parent' && r.key !== 'student')).map((r) => [r.id, r.name]) }]} submit={async (b) => { setSent(await send('POST', '/invitations', { ...b, full_name: person.full_name, link_type: type, link_id: person.id })); }} />}
    {sent && <InviteLink sent={sent} onClose={() => setSent(null)} />}</>;
}
export function InviteLink({ sent, onClose }: { sent: Row; onClose: () => void }) {
  const url = WEB_ORIGIN + sent.path;
  return <Modal title={sent.emailed ? 'Invitation sent' : 'Invitation ready'} onClose={onClose} footer={<Button kind="main" run={async () => { await navigator.clipboard.writeText(url).catch(() => {}); onClose(); }}>Copy link and close</Button>}><p>{sent.emailed ? 'We emailed this link. You can also share it yourself.' : 'This server has no email set up, so send this link to the person yourself.'} It works once, for 7 days, and is not shown again.</p><input className="in code" style={{ marginTop: 12 }} readOnly value={url} aria-label="Invitation link" onFocus={(e) => e.target.select()} /></Modal>;
}
function LinkGuardian({ studentId, have, onClose }: { studentId: string; have: string[]; onClose: () => void }) {
  const { send } = useAct(), [q, setQ] = useState(''), d = useGet(`/guardians?size=30&q=${encodeURIComponent(q)}`, { keep: true }).data;
  return <FormModal title="Link an existing guardian" onClose={onClose} intro={<><p className="muted small" style={{ marginBottom: 10 }}>Use this for brothers and sisters, so a parent sees all their children in one place.</p><Search label="Find by name, phone or email" value={q} onChange={setQ} /></>} initial={{ can_pickup: true }}
    fields={[{ name: 'guardian_id', label: 'Guardian', type: 'select', required: true, options: (d?.items ?? []).filter((g: Row) => !have.includes(g.id)).map((g: Row) => [g.id, `${g.full_name}${g.phone ? `, ${g.phone}` : ''}`]) }, { name: 'relationship', label: 'Relationship to this student', required: true }, { name: 'is_primary', label: 'Main contact', type: 'checkbox', half: true }, { name: 'can_pickup', label: 'May collect the child', type: 'checkbox', half: true }]} submit={(b) => send('POST', `/students/${studentId}/guardians/link`, b, 'Guardian linked')} />;
}
export const MARK: Record<string, any> = { present: 'good', late: 'warn', absent: 'bad', excused: 'info', on_leave: 'info' };
function AttendanceTab({ id }: { id: string }) {
  const q = useGet(`/students/${id}/attendance`);
  return <Load q={q}>{(d) => <div className="stack"><Stats items={[{ label: 'Attendance', value: percent(d.totals.attended, d.totals.total) }, { label: 'Absent', value: d.totals.absent, bad: d.totals.absent > 0 }, { label: 'Late', value: d.totals.late }, { label: 'Excused', value: d.totals.excused }]} /><Panel title="Register entries" flush><Table caption="Attendance" rows={d.records} empty={<Empty title="No registers taken yet" />} cols={[{ h: 'Date', cell: (r) => date(r.on_date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) }, { h: 'Mark', cell: (r) => <Badge kind={MARK[r.status]}>{label(r.status)}</Badge> }, { h: 'Note', cell: (r) => r.note }]} /></Panel></div>}</Load>;
}
function ResultsTab({ id }: { id: string }) {
  const q = useGet<Row[]>('/exams');
  return <Panel title="Report cards" flush><Load q={q}>{(l) => { const p = l.filter((e) => e.status === 'published'); return p.length ? <ul className="list">{p.map((e) => <li key={e.id}><Link to={`/exams/${e.id}/report/${id}`}><b className="grow">{e.name}</b><span className="muted small">{e.term}, {e.academic_year}</span></Link></li>)}</ul> : <Empty title="No published results yet" />; }}</Load></Panel>;
}
function FeesTab({ id }: { id: string }) {
  const q = useGet(`/invoices?student_id=${id}&size=100`);
  return <Panel title="Invoices" flush><Load q={q}>{(d) => <Table caption="Invoices" rows={d.items} to={(i) => `/finance/invoices/${i.id}`} empty={<Empty title="Nothing billed yet" />} cols={[{ h: 'Invoice', cell: (i) => <span className="code">{i.number}</span> }, { h: 'Due', cell: (i) => date(i.due_on) }, { h: 'Total', r: true, cell: (i) => money(i.total_minor) }, { h: 'Balance', r: true, cell: (i) => money(i.balance_minor) }, { h: 'Status', cell: (i) => <Badge kind={STATE[i.state]}>{STATE_LABEL[i.state]}</Badge> }]} />}</Load></Panel>;
}
const healthFields: Field[] = [{ name: 'allergies', label: 'Allergies', type: 'textarea', rows: 2 }, { name: 'conditions', label: 'Medical conditions', type: 'textarea', rows: 3 }, { name: 'medication', label: 'Medication', type: 'textarea', rows: 2 }, { name: 'blood_group', label: 'Blood group', half: true }, { name: 'emergency_contact', label: 'Emergency contact', half: true }, { name: 'doctor', label: 'Doctor or clinic' }, { name: 'notes', label: 'Notes', type: 'textarea' }];
function Health({ id }: { id: string }) {
  const q = useGet(`/students/${id}/health`), { send } = useAct(), [edit, setEdit] = useState(false);
  return <Load q={q}>{(h) => <Panel title="Health record" actions={<Button sm onClick={() => setEdit(true)}>{h ? 'Edit' : 'Add health record'}</Button>}><p className="notice info" style={{ marginBottom: 14 }}>Confidential. Each time this is opened, your name and the time are recorded.</p>{h ? <><dl className="dl">{healthFields.map((x) => <span key={x.name} style={{ display: 'contents' }}><dt>{x.label}</dt><dd className="pre">{h[x.name] ?? '–'}</dd></span>)}</dl><p className="muted small" style={{ marginTop: 14 }}>Updated {ago(h.updated_at)} by {h.updated_by}</p></> : <p>Nothing recorded for this student.</p>}{edit && <FormModal title="Health record" fields={healthFields} initial={h ?? {}} onClose={() => setEdit(false)} submit={(b) => send('PUT', `/students/${id}/health`, b, 'Health record saved')} />}</Panel>}</Load>;
}
function Documents({ id }: { id: string }) {
  const { can } = useSchool(), q = useGet<Row[]>(`/files?scope=student&scope_id=${id}`);
  return <Panel title="Documents" actions={can('students.write') && <UploadButton scope="student" scopeId={id} />}><Load q={q} rows={2}>{(l) => (l.length ? <FileList files={l} canRemove={can('students.write')} /> : <Empty title="No documents">Birth certificates, transfer letters and similar papers go here.</Empty>)}</Load></Panel>;
}

const APP: Record<string, any> = { received: 'warn', reviewing: 'info', offered: 'info', enrolled: 'good', declined: 'bad' };
export function Admissions() {
  const { school, can } = useSchool(), { f, set, query } = useFilters(), { send, tap } = useAct(), go = useGo(), a = useGet('/academics').data, q = useGet(`/applications${query('q', 'status')}`, { keep: true });
  const [open, setOpen] = useState<Row | null>(null), [act, setAct] = useState('');
  const link = `${WEB_ORIGIN}/apply/${school.slug}`;
  return <div className="stack"><PageHead title="Admissions" note={school.admissions_open ? <>Families can apply at <a href={link}>{link}</a></> : 'Online applications are closed.'}>{can('school.manage') && <Button run={() => tap('PATCH', '', { admissions_open: !school.admissions_open }, school.admissions_open ? 'Online applications closed' : 'Online applications open')}>{school.admissions_open ? 'Close applications' : 'Open applications'}</Button>}<Button kind="main" icon={<Plus size={17} />} onClick={() => setAct('new')}>Record application</Button></PageHead>
    <Panel flush><header><Search label="Child, guardian or reference" value={f('q')} onChange={(v) => set('q', v)} /><Select label="Status" all="All statuses" value={f('status')} onChange={(v) => set('status', v)} options={APPLICATION_STATUSES.map((s) => [s, label(s)])} /></header>
      <Load q={q}>{(d) => <><Table caption="Applications" rows={d.items} empty={<Empty title="No applications here" />} cols={[{ h: 'Child', cell: (r) => <button className="btn plain sm" style={{ padding: 0 }} onClick={() => setOpen(r)}>{name(r)}</button> }, { h: 'For', cell: (r) => r.grade_level }, { h: 'Guardian', cell: (r) => r.guardian_name }, { h: 'Reference', cell: (r) => <span className="code">{r.reference}</span> }, { h: 'Received', cell: (r) => ago(r.created_at) }, { h: 'Status', cell: (r) => <Badge kind={APP[r.status]}>{label(r.status)}</Badge> }]} /><Pager d={d} set={(p) => set('page', String(p))} /></>}</Load></Panel>
    {open && !act && <Modal title={name(open)} onClose={() => setOpen(null)} footer={open.status === 'enrolled' ? <Button kind="main" onClick={() => go(`/students/${open.student_id}`)}>Open student record</Button> : <><Button kind="bad" onClick={() => setAct('declined')}>Decline</Button>{open.status === 'received' && <Button run={async () => { if (await tap('PATCH', `/applications/${open.id}`, { status: 'reviewing' }, 'Moved to reviewing')) setOpen(null); }}>Start review</Button>}{open.status === 'offered' ? <Button kind="main" onClick={() => setAct('enrol')}>Enrol</Button> : <Button kind="main" run={async () => { if (await tap('PATCH', `/applications/${open.id}`, { status: 'offered' }, 'Place offered')) setOpen(null); }}>Offer a place</Button>}</>}>
      <dl className="dl"><dt>Reference</dt><dd className="code">{open.reference}</dd><dt>Applying for</dt><dd>{open.grade_level}</dd><dt>Born</dt><dd>{date(open.date_of_birth)}</dd><dt>Previous school</dt><dd>{open.previous_school ?? '–'}</dd><dt>Guardian</dt><dd>{open.guardian_name}, {open.guardian_relationship}</dd><dt>Phone</dt><dd><a href={`tel:${open.guardian_phone}`}>{open.guardian_phone}</a></dd><dt>Email</dt><dd>{open.guardian_email ?? '–'}</dd><dt>Message</dt><dd className="pre">{open.message ?? '–'}</dd><dt>Received</dt><dd>{dateTime(open.created_at)}, {open.source === 'online' ? 'online' : 'recorded by the office'}</dd>{open.decision_note && <><dt>Decision note</dt><dd>{open.decision_note}</dd></>}</dl></Modal>}
    {act === 'declined' && open && <FormModal title={`Decline ${name(open)}`} action="Decline" onClose={() => setAct('')} fields={[{ name: 'decision_note', label: 'Reason', type: 'textarea', required: true, hint: 'Kept with the application. It is not sent to the family.' }]} submit={async (b) => { await send('PATCH', `/applications/${open.id}`, { ...b, status: 'declined' }, 'Application declined'); setOpen(null); }} />}
    {act === 'enrol' && open && <FormModal title={`Enrol ${name(open)}`} action="Enrol" onClose={() => setAct('')} fields={[{ name: 'class_id', label: 'Class', type: 'select', required: true, options: classOptions(a?.classes) }]} submit={async (b) => { const s = await send('POST', `/applications/${open.id}/enrol`, b, 'Student enrolled'); go(`/students/${s.id}`); }} />}
    {act === 'new' && <FormModal title="Record application" onClose={() => setAct('')} initial={{ gender: 'undisclosed' }} fields={[{ name: 'first_name', label: 'Child’s first name', required: true, half: true }, { name: 'last_name', label: 'Child’s last name', required: true, half: true }, { name: 'date_of_birth', label: 'Date of birth', type: 'date', required: true, half: true }, { name: 'gender', label: 'Gender', type: 'select', required: true, options: genders, half: true }, { name: 'grade_level_id', label: 'Applying for', type: 'select', required: true, options: (a?.grade_levels ?? []).map((g: Row) => [g.id, g.name]) }, { name: 'guardian_name', label: 'Guardian name', required: true, half: true }, { name: 'guardian_relationship', label: 'Relationship', required: true, half: true }, { name: 'guardian_phone', label: 'Phone', type: 'tel', required: true, half: true }, { name: 'guardian_email', label: 'Email', type: 'email', half: true }, { name: 'previous_school', label: 'Previous school' }, { name: 'message', label: 'Notes', type: 'textarea' }]} submit={(b) => send('POST', '/applications', b, 'Application recorded')} />}
  </div>;
}
