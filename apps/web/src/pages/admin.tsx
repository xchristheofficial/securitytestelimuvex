import { Download } from 'lucide-react';
import { useState } from 'react';
import { PERMISSIONS, type Permission } from '@elimuvex/shared';
import { download, type Row } from '../lib/api.ts';
import { countries, currencies, timezones } from '../lib/countries.ts';
import { ago, date, dateTime, label } from '../lib/format.ts';
import { WEB_ORIGIN } from '../lib/native.ts';
import { useAct, useGet, useSchool, useSession } from '../lib/session.tsx';
import { toast } from '../ui/feedback.tsx';
import { SchoolLogo, UploadButton } from '../ui/files.tsx';
import { Fields, FormModal, useForm } from '../ui/form.tsx';
import { Badge, Button, Confirm, Empty, Load, Modal, PageHead, Pager, Panel, Search, Select, Table, Tabs, useFilters } from '../ui/kit.tsx';
import { InviteLink } from './people.tsx';

// ---- who can do what
export function Access() {
  const { can } = useSchool(), users = can('users.manage'), { f, set } = useFilters({ tab: users ? 'people' : 'roles' }), roles = useGet<Row[]>('/roles').data ?? [], { send } = useAct(), [open, setOpen] = useState(false), [sent, setSent] = useState<Row | null>(null);
  return <div className="stack"><PageHead title="People and access">{users && <Button kind="main" disabled={!roles.length} onClick={() => setOpen(true)}>Invite someone</Button>}</PageHead>
    <Tabs tabs={[...(users ? [['people', 'People'], ['invitations', 'Open invitations']] as [string, string][] : []), ['roles', 'Roles']]} value={f('tab')} onChange={(v) => set('tab', v)} />
    {f('tab') === 'people' && users && <Members roles={roles} />}{f('tab') === 'invitations' && users && <Invitations />}{f('tab') === 'roles' && <Roles roles={roles} />}
    {open && <FormModal title="Invite someone" action="Create invitation" onClose={() => setOpen(false)} intro={<p className="muted small">To invite a teacher or a parent, open their staff or student record and use Invite there. That connects them to their classes or children.</p>} fields={[{ name: 'full_name', label: 'Full name', required: true }, { name: 'email', label: 'Email', type: 'email', required: true }, { name: 'role_ids', label: 'Roles', type: 'checks', required: true, options: roles.map((r) => [r.id, r.name]) }]} submit={async (b) => setSent(await send('POST', '/invitations', b))} />}
    {sent && <InviteLink sent={sent} onClose={() => setSent(null)} />}</div>;
}
function Members({ roles }: { roles: Row[] }) {
  const { me } = useSchool(), { f, set, query } = useFilters(), q = useGet(`/members${query('q')}`, { keep: true }), { send, tap } = useAct(), [edit, setEdit] = useState<Row | null>(null), [stop, setStop] = useState<Row | null>(null);
  return <Panel flush><header><Search label="Name, email or username" value={f('q')} onChange={(v) => set('q', v)} /></header><Load q={q}>{(d) => <><Table caption="People with access" rows={d.items} empty={<Empty title="Nobody matches" />} cols={[{ h: 'Name', cell: (m) => <>{m.full_name}<span className="muted small" style={{ display: 'block', fontWeight: 400 }}>{m.email ?? m.username}</span></> }, { h: 'Roles', cell: (m) => m.roles.map((r: Row) => r.name).join(', ') }, { h: 'Two-step sign-in', cell: (m) => (m.mfa_enabled ? <Badge kind="good">On</Badge> : 'Off') }, { h: 'Last signed in', cell: (m) => (m.last_login_at ? ago(m.last_login_at) : 'Never') }, { h: '', r: true, cell: (m) => <div className="row" style={{ justifyContent: 'flex-end' }}>{m.status === 'suspended' ? <><Badge kind="bad">Suspended</Badge><Button sm run={() => tap('PATCH', `/members/${m.id}`, { status: 'active' }, 'Access restored')}>Restore</Button></> : <><Button sm onClick={() => setEdit(m)}>Change roles</Button>{m.user_id !== me.user_id && <Button sm kind="plain" onClick={() => setStop(m)}>Suspend</Button>}</>}</div> }]} /><Pager d={d} set={(p) => set('page', String(p))} /></>}</Load>
    {edit && <FormModal title={`Roles for ${edit.full_name}`} initial={{ role_ids: edit.roles.map((r: Row) => r.id) }} onClose={() => setEdit(null)} fields={[{ name: 'role_ids', label: 'Roles', type: 'checks', required: true, options: roles.map((r) => [r.id, r.name]), hint: 'Changes apply at their next click.' }]} submit={(b) => send('PATCH', `/members/${edit.id}`, b, 'Roles changed')} />}
    {stop && <Confirm bad title={`Suspend ${stop.full_name}?`} action="Suspend access" onClose={() => setStop(null)} onYes={() => tap('PATCH', `/members/${stop.id}`, { status: 'suspended' }, 'Access suspended')}>They lose access to this school at once. Their records stay, and you can restore access later.</Confirm>}</Panel>;
}
function Invitations() {
  const q = useGet<Row[]>('/invitations'), { tap } = useAct();
  return <Panel flush><Load q={q}>{(l) => <Table caption="Open invitations" rows={l} empty={<Empty title="No open invitations" />} cols={[{ h: 'Name', cell: (i) => i.full_name }, { h: 'Email', cell: (i) => i.email }, { h: 'Roles', cell: (i) => (i.roles ?? []).join(', ') }, { h: 'Expires', cell: (i) => (i.expired ? <Badge kind="warn">Expired</Badge> : dateTime(i.expires_at)) }, { h: '', r: true, cell: (i) => <Button sm run={() => tap('DELETE', `/invitations/${i.id}`, undefined, 'Invitation cancelled')}>Cancel</Button> }]} />}</Load></Panel>;
}
function Roles({ roles }: { roles: Row[] }) {
  const { can } = useSchool(), { tap } = useAct(), [edit, setEdit] = useState<Row | null>(null), w = can('roles.manage');
  return <Panel title="Roles" flush actions={w && <Button sm onClick={() => setEdit({ permissions: [] })}>Add role</Button>}><Table caption="Roles" rows={roles} empty={null} cols={[{ h: 'Role', cell: (r) => <>{r.name}<span className="muted small" style={{ display: 'block', fontWeight: 400 }}>{r.description}</span></> }, { h: 'People', r: true, cell: (r) => r.members }, { h: 'Permissions', r: true, cell: (r) => (r.key === 'owner' ? 'All' : r.permissions.length) }, ...(w ? [{ h: '', r: true, cell: (r: Row) => <div className="row" style={{ justifyContent: 'flex-end' }}>{r.key !== 'owner' && <Button sm onClick={() => setEdit(r)}>Edit</Button>}{!r.key && !r.members && <Button sm kind="plain" sure run={() => tap('DELETE', `/roles/${r.id}`, undefined, 'Role removed')}>Remove</Button>}</div> }] : [])]} />
    {edit && <RoleForm role={edit} onClose={() => setEdit(null)} />}</Panel>;
}
function RoleForm({ role, onClose }: { role: Row; onClose: () => void }) {
  const { can } = useSchool(), { tap } = useAct(), [name, setName] = useState(role.name ?? ''), [about, setAbout] = useState(role.description ?? ''), [have, setHave] = useState<Set<string>>(new Set(role.permissions)), all = Object.entries(PERMISSIONS) as [Permission, readonly [string, string]][], groups = [...new Set(all.map(([, [g]]) => g))];
  return <Modal title={role.id ? `Edit ${role.name}` : 'Add role'} className="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="main" disabled={!name.trim()} run={async () => { if (await tap(role.id ? 'PUT' : 'POST', role.id ? `/roles/${role.id}` : '/roles', { name, description: about, permissions: [...have] }, 'Role saved')) onClose(); }}>Save</Button></>}><div className="stack">
    <div className="field"><label htmlFor="rn">Role name</label><input id="rn" className="in" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></div><div className="field"><label htmlFor="rd">What this role is for</label><input id="rd" className="in" maxLength={200} value={about} onChange={(e) => setAbout(e.target.value)} /></div>
    {groups.map((g) => <fieldset key={g} className="field"><legend>{g}</legend>{all.filter(([, [x]]) => x === g).map(([k, [, text]]) => <label key={k} className="check"><input type="checkbox" checked={have.has(k)} disabled={!can(k)} onChange={(e) => { const n = new Set(have); e.target.checked ? n.add(k) : n.delete(k); setHave(n); }} /><span>{text}{!can(k) && <span className="muted small"> (you do not have this yourself)</span>}</span></label>)}</fieldset>)}</div></Modal>;
}

// ---- school profile
export function Settings() {
  const { can } = useSchool();
  return <div className="stack" style={{ maxWidth: 820 }}><PageHead title="School settings" />{can('school.manage') && <><Brand /><Profile /><Rules /></>}{can('data.export') && <Export />}{can('sync.manage') && <Sync />}</div>;
}
function Brand() {
  const { school } = useSchool(), { reload } = useSession(), { tap } = useAct(), [color, setColor] = useState(school.brand_color);
  return <Panel title="Identity"><div className="stack"><div className="row between"><div className="row"><span style={{ width: 56, height: 56, display: 'grid', placeItems: 'center' }}><SchoolLogo school={school} /></span><div><b>Logo</b><p className="muted small">A square PNG or JPEG under 1 MB works best.</p></div></div><div className="row">{school.logo_file_id && <Button sm sure run={async () => { await tap('DELETE', `/files/${school.logo_file_id}`, undefined, 'Logo removed'); await reload(); }}>Remove</Button>}<UploadButton scope="school" scopeId={school.id} label={school.logo_file_id ? 'Change logo' : 'Upload logo'} accept=".png,.jpg,.jpeg,.webp" onDone={() => void reload()} /></div></div>
    <div className="row between"><div><label htmlFor="bc"><b>School colour</b></label><p className="muted small">Used for the menu and main buttons. It is adjusted where needed so text stays readable.</p></div><div className="row"><input id="bc" type="color" className="in" style={{ width: 64 }} value={color} onChange={(e) => setColor(e.target.value)} /><Button sm disabled={color === school.brand_color} run={async () => { await tap('PATCH', '', { brand_color: color }, 'School colour changed'); await reload(); }}>Use this colour</Button></div></div></div></Panel>;
}
function Profile() {
  const { school } = useSchool(), { reload } = useSession(), { send } = useAct();
  const form = useForm([{ name: 'name', label: 'School name', required: true }, { name: 'motto', label: 'Motto' }, { name: 'address', label: 'Address' }, { name: 'phone', label: 'Phone', type: 'tel', half: true }, { name: 'email', label: 'Email', type: 'email', half: true }, { name: 'website', label: 'Website', type: 'url', placeholder: 'https://' }, { name: 'country', label: 'Country', type: 'select', required: true, options: countries(), half: true }, { name: 'currency', label: 'Currency', type: 'select', required: true, options: currencies(), half: true, hint: 'Cannot change after the first invoice' }, { name: 'timezone', label: 'Time zone', type: 'select', required: true, options: timezones(), half: true }, { name: 'locale', label: 'Date and number style', required: true, half: true, hint: 'For example en-KE or fr-CI' }], school, async (b) => { await send('PATCH', '', b, 'School profile saved'); await reload(); });
  return <Panel title="Profile"><form ref={form.root} className="form" noValidate onSubmit={form.onSubmit}><Fields form={form} /><div><Button kind="main" type="submit" disabled={form.busy}>Save profile</Button></div></form></Panel>;
}
function Rules() {
  const { school } = useSchool(), { tap } = useAct(), link = `${WEB_ORIGIN}/apply/${school.slug}`;
  const row = (key: string, title: string, text: string) => <div className="row between"><div className="grow" style={{ minWidth: 220, maxWidth: '58ch' }}><b>{title}</b> <Badge kind={school[key] ? 'good' : undefined}>{school[key] ? 'On' : 'Off'}</Badge><p className="muted small">{text}</p></div><Button sm run={() => tap('PATCH', '', { [key]: !school[key] }, 'Saved')}>{school[key] ? 'Turn off' : 'Turn on'}</Button></div>;
  return <Panel title="Admissions and security"><div className="stack">{row('admissions_open', 'Online applications', 'Families can apply through a public form. Applications arrive under Admissions.')}{school.admissions_open && <p className="row"><a className="code" href={link} target="_blank" rel="noreferrer">{link}</a><Button sm run={() => navigator.clipboard.writeText(link).then(() => toast('Link copied'))}>Copy link</Button></p>}{row('require_staff_mfa', 'Two-step sign-in for staff', 'Staff must turn on two-step sign-in before they can open this school. Turn it on for your own account first.')}</div></Panel>;
}
function Export() {
  const { base, school, today } = useSchool();
  return <Panel title="Your data"><div className="row between"><p className="muted" style={{ maxWidth: '58ch' }}>Download the school’s records as one JSON file. It contains personal details of children, so keep it somewhere safe. Each download is recorded in the audit log. Attached files are not included.</p><Button icon={<Download size={17} />} run={() => download(`${base}/export`, `${school.slug}-${today}.json`).catch((e) => toast(e.message, 'bad'))}>Download</Button></div></Panel>;
}

// ---- synchronization
function Sync() {
  const status = useGet<Row>('/sync/status', { keep: true }), conflicts = useGet<Row[]>('/sync/conflicts'), { reload } = useSession(), { tap } = useAct(), [open, setOpen] = useState<Row | null>(null);
  const devs: Row[] = status.data?.devices ?? [], totals: Row = status.data?.totals ?? {}, ccount: Record<string, number> = {};
  for (const c of (status.data?.conflicts ?? [])) ccount[c.status] = c.n;
  const openN = ccount['open'] ?? 0;
  return <div className="stack">
    <Panel title="Synchronisation" actions={<Button sm run={() => reload()}>Refresh</Button>}>
      <p className="muted" style={{ maxWidth: '62ch' }}>Offline-first devices — phones, tablets and the web app — keep working without a connection and merge their changes when they reconnect. Each device registers once and is listed below. Conflicts, where two devices changed the same record, are held here for a decision.</p>
      <div className="stats">
        <div><b>{totals.devices ?? 0}</b><span>Devices</span></div>
        <div><b>{totals.changes ?? 0}</b><span>Changes synced</span></div>
        <div><b>{totals.revisions ?? 0}</b><span>Revisions</span></div>
        <div className={openN > 0 ? 'bad' : ''}><b>{openN}</b><span>Open conflicts</span></div>
      </div>
    </Panel>

    <Panel title="Devices" flush><Load q={status}>{() => <Table caption="Registered sync devices" rows={devs} empty={<Empty title="No devices have registered yet" />} cols={[
      { h: 'Device', cell: (d) => <><b>{d.name || d.device_id}</b><span className="muted small" style={{ display: 'block', fontWeight: 400 }}>{d.device_id}</span></> },
      { h: 'Kind', cell: (d) => <Badge kind={d.kind === 'android' ? 'info' : undefined}>{d.kind}</Badge> },
      { h: 'App version', cell: (d) => d.app_version ?? '—' },
      { h: 'Last seen', cell: (d) => d.revoked_at ? <Badge kind="bad">Revoked</Badge> : d.last_seen ? ago(d.last_seen) : 'Never' },
      { h: 'Pending', cell: (d) => (d.pending ?? 0) },
      { h: '', r: true, cell: (d) => <Button sm kind="plain" sure disabled={!!d.revoked_at} run={() => tap('POST', `/sync/devices/${encodeURIComponent(d.device_id)}/revoke`, undefined, 'Device revoked')}>Revoke</Button> }
    ]} />}</Load></Panel>

    <Panel title="Conflicts" flush actions={openN > 0 && <Badge kind="warn">{openN} open</Badge>}>
      <Load q={conflicts}>{(rows) => <Table caption="Held changes awaiting a decision" rows={rows} empty={<Empty title="No conflicts to resolve" />} cols={[
        { h: 'Record', cell: (c) => <>{c.table_name} <span className="muted small">·</span> {c.entity_id}</> },
        { h: 'Raised', cell: (c) => <span className="nowrap">{dateTime(c.created_at)}</span> },
        { h: 'Base / server', cell: (c) => `rev ${c.base_rev ?? '—'} / ${c.server_rev ?? '—'}` },
        { h: '', r: true, cell: (c) => <Button sm disabled={c.status !== 'open'} onClick={() => setOpen(c)}>Resolve</Button> }
      ]} />}</Load></Panel>

    {open && <ConflictModal conflict={open} onClose={() => setOpen(null)} onResolved={() => { setOpen(null); void reload(); }} />}
  </div>;
}
function ConflictModal({ conflict, onClose, onResolved }: { conflict: Row; onClose: () => void; onResolved: () => void }) {
  const { tap } = useAct(), [note, setNote] = useState('');
  const choose = (resolution: 'accept_client' | 'accept_server' | 'discard') => tap('POST', `/sync/conflicts/${conflict.id}/resolve`, { resolution, note: note || undefined }, 'Conflict resolved').then(onResolved);
  return <Modal title={`Resolve: ${conflict.table_name}`} className="wide" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="main" run={() => choose('accept_server')}>Keep server</Button><Button kind="plain" run={() => choose('accept_client')}>Take device value</Button><Button kind="plain" sure run={() => choose('discard')}>Discard device value</Button></>}>
    <p className="muted small">Record <b>{conflict.entity_id}</b> was changed while offline. The device sent a newer value than the server already holds. Choose which value to keep.</p>
    <div className="field"><label htmlFor="cn">Note (optional)</label><input id="cn" className="in" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></div>
  </Modal>;
}

// ---- audit
const ENTITY: Record<string, string> = { students: 'Student', student_guardians: 'Guardian link', guardians: 'Guardian', staff: 'Staff record', invoices: 'Invoice', invoice_lines: 'Invoice line', payments: 'Payment', expenses: 'Expense', fee_items: 'Fee', exams: 'Exam', exam_papers: 'Exam paper', exam_marks: 'Exam mark', report_comments: 'Report comment', grade_bands: 'Grade', attendance_registers: 'Register', attendance_marks: 'Attendance mark', staff_attendance: 'Staff attendance', memberships: 'Access', membership_roles: 'Role assignment', roles: 'Role', invitations: 'Invitation', schools: 'School settings', capabilities: 'Vision setting', student_health: 'Health record', safeguarding_concerns: 'Safeguarding case', concern_actions: 'Safeguarding action', conversations: 'Conversation', files: 'File', behaviour_records: 'Behaviour record', leave_requests: 'Leave request', leave_types: 'Leave type', academic_years: 'Academic year', terms: 'Term', grade_levels: 'Grade level', classes: 'Class', subjects: 'Subject', courses: 'Course', enrolments: 'Class place', periods: 'Period', timetable_slots: 'Timetable lesson', lessons: 'Lesson', assignments: 'Assignment', submissions: 'Handed-in work', quizzes: 'Quiz', questions: 'Quiz question', attempts: 'Quiz attempt', course_posts: 'Discussion post', announcements: 'Notice', events: 'Event', applications: 'Application', books: 'Book', book_copies: 'Book copy', loans: 'Book loan', routes: 'Bus route', route_stops: 'Bus stop', route_riders: 'Bus place', trips: 'Bus trip', vehicles: 'Vehicle', visitors: 'Visitor', id_cards: 'ID card', gate_events: 'Gate scan', consents: 'Consent' };
const ACTION: Record<string, string> = { insert: 'Added', update: 'Changed', delete: 'Removed', read: 'Opened', export: 'Exported', reopen: 'Reopened', view: 'Opened', oversight_view: 'Reviewed', reset_login: 'Reset sign-in' };
export function Audit() {
  const { f, set, query } = useFilters(), q = useGet(`/audit${query('q', 'entity')}`, { keep: true });
  return <div className="stack"><PageHead title="Audit log" note="Every change to school records, and every time a confidential record is opened. Nobody can edit or delete entries, and values are not shown here." />
    <Panel flush><header><Search label="Person, child or record type" value={f('q')} onChange={(v) => set('q', v)} /><Select label="Record" all="Every record" value={f('entity')} onChange={(v) => set('entity', v)} options={Object.entries(ENTITY).sort((a, b) => a[1].localeCompare(b[1]))} /></header>
      <Load q={q}>{(d) => <><Table caption="Audit log" rows={d.items} empty={<Empty title="Nothing matches" />} cols={[{ h: 'When', cell: (a) => <span className="nowrap" title={date(a.at)}>{dateTime(a.at)}</span> }, { h: 'Who', cell: (a) => a.actor ?? 'System' }, { h: 'What', cell: (a) => `${ACTION[a.action] ?? label(a.action)}: ${ENTITY[a.entity] ?? label(a.entity)}` }, { h: 'Whose', cell: (a) => a.about }, { h: 'Fields', cell: (a) => (a.changed ?? []).map((c: string) => label(c.replace(/_(id|enc|minor)$/, '')).toLowerCase()).join(', ') || a.details?.reason }]} /><Pager d={d} set={(p) => set('page', String(p))} /></>}</Load></Panel></div>;
}
