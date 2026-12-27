import { Bell, BookOpen, Bus, CalendarDays, ChevronsUpDown, ClipboardCheck, Coins, DoorOpen, GraduationCap, Hand, HeartHandshake, History, House, LayoutGrid, Library, MailOpen, Megaphone, MessageSquare, Plane, ScanLine, Settings2, ShieldCheck, Table2, UserRound, Users, WifiOff } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link as RouterLink, useLocation } from 'react-router';
import { discard, flush, retry, useStatus } from './lib/api.ts';
import { ago, time } from './lib/format.ts';
import { useAct, useGet, useSchool, useSession, type SchoolCtx } from './lib/session.tsx';
import { SchoolLogo } from './ui/files.tsx';
import { Button, Empty, Link, Load, Modal, NavLink, useGo } from './ui/kit.tsx';

type Item = [string, string, typeof House];
/** What each person sees in the menu. The server enforces access; this only avoids showing doors that will not open. */
function menu({ can, me, isStaff }: SchoolCtx): { title?: string; items: Item[] }[] {
  const yes = (show: unknown, ...i: Item): Item[] => (show ? [i] : []);
  const learner = !!me.student, parent = !!me.children.length;
  const all: { title?: string; items: Item[] }[] = [
    { items: [['/', 'Home', House], ['/messages', 'Messages', MessageSquare], ['/announcements', 'Notices', Megaphone], ['/calendar', 'Calendar', CalendarDays]] },
    { title: 'Learning', items: [['/courses', 'Courses', BookOpen], ['/timetable', 'Timetable', Table2], ['/exams', isStaff ? 'Exams' : 'Results', GraduationCap]] },
    { title: 'Campus', items: [
      ...yes(learner, `/students/${me.student?.id}`, 'My record', UserRound), ...yes(isStaff, '/students', 'Students', Users), ...yes(!isStaff && parent, '/students', me.children.length === 1 ? 'My child' : 'My children', Users),
      ...yes(can('attendance.take', 'attendance.manage', 'leadership.dashboard', 'staff.read', 'staff.write'), '/attendance', 'Attendance', ClipboardCheck), ...yes(can('behaviour.record'), '/behaviour', 'Behaviour', Hand), ...yes(can('admissions.manage'), '/admissions', 'Admissions', MailOpen),
      ...yes(can('finance.read') || parent || learner, '/finance', can('finance.read') ? 'Finance' : 'Fees', Coins), ...yes(can('staff.read'), '/staff', 'Staff', UserRound), ...yes(me.staff || can('leave.approve'), '/leave', 'Leave', Plane),
      ['/library', 'Library', Library], ...yes(can('transport.manage') || parent || learner, '/transport', 'Transport', Bus), ...yes(can('visitors.manage'), '/visitors', 'Visitors', DoorOpen), ...yes(can('safeguarding.report', 'safeguarding.manage'), '/safeguarding', isStaff ? 'Safeguarding' : 'Get help', HeartHandshake)] },
    { title: 'Vision', items: yes(can('vision.scan', 'vision.manage'), '/vision', 'Gate and ID cards', ScanLine) },
    { title: 'School', items: [...yes(can('academics.manage'), '/setup', 'Academic setup', LayoutGrid), ...yes(can('users.manage', 'roles.manage'), '/access', 'People and access', ShieldCheck), ...yes(can('school.manage', 'data.export'), '/settings', 'School settings', Settings2), ...yes(can('audit.read'), '/audit', 'Audit log', History)] },
  ];
  return all.filter((g) => g.items.length);
}
function Nav({ onClick }: { onClick?: () => void }) {
  const box = useRef<HTMLElement>(null), { pathname } = useLocation();
  useEffect(() => { box.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [pathname]);
  return <nav className="nav" aria-label="Main" ref={box}>{menu(useSchool()).map((g, i) => <div key={i}>{g.title && <h2>{g.title}</h2>}{g.items.map(([to, label, Icon]) => <NavLink key={to} to={to} end={to === '/'} onClick={onClick}><Icon size={18} aria-hidden />{label}</NavLink>)}</div>)}</nav>;
}

export function Shell({ children }: { children: ReactNode }) {
  const ctx = useSchool(), { school } = ctx, { user, schools } = useSession(), { pathname } = useLocation(), main = useRef<HTMLElement>(null);
  const [panel, setPanel] = useState<'' | 'menu' | 'schools' | 'bell'>(''), first = useRef(true);
  const n = useGet('/notifications', { every: 60_000 }).data, status = useStatus();
  useEffect(() => { localStorage.setItem('evx-school', school.slug); }, [school.slug]);
  // Move keyboard and screen-reader users to the new page instead of leaving them on the old link.
  useEffect(() => { setPanel(''); if (first.current) { first.current = false; return; } window.scrollTo(0, 0); main.current?.focus({ preventScroll: true }); }, [pathname]);
  const all = menu(ctx).flatMap((g) => g.items), quick = (ctx.isStaff && !ctx.can('learning.teach') ? ['/', '/students', '/messages'] : ctx.can('attendance.take') ? ['/', '/courses', '/attendance', '/messages'] : ['/', '/courses', '/timetable', '/messages']).flatMap((p) => all.filter((i) => i[0] === p));
  const switcher = <button className="switch brandmark" onClick={() => setPanel('schools')} aria-label={`${school.name}. Change school`}><SchoolLogo school={school} /><b className="grow">{school.name}</b><ChevronsUpDown className="chev" aria-hidden /></button>;
  return <div className="shell" style={{ '--mark-bg': 'rgb(255 255 255 / .16)', '--mark': 'currentColor' } as any}>
    <a className="skip" href="#main">Skip to content</a>
    <aside className="side">{switcher}<Nav /><footer>ELIMUVEX</footer></aside>
    <div style={{ minWidth: 0 }}>
      <header className="top"><button className="iconbtn menu" onClick={() => setPanel('schools')} aria-label={`${school.name}. Change school`}><span className="brandmark"><SchoolLogo school={school} /></span></button><span className="name">{school.name}</span>
        <button className="iconbtn" onClick={() => setPanel('bell')} aria-label={`Notifications${n?.unread ? `, ${n.unread} unread` : ''}`}><Bell size={20} />{!!n?.unread && <span className="count">{n.unread > 99 ? '99+' : n.unread}</span>}</button>
        <RouterLink className="iconbtn" to="/account" aria-label={`Your account, ${user!.full_name}`}><UserRound size={20} /></RouterLink></header>
      <StatusBar />
      <main id="main" ref={main} tabIndex={-1}>{children}</main>
    </div>
    <nav className="tabbar" aria-label="Quick links">{quick.map(([to, label, Icon]) => <NavLink key={to} to={to} end={to === '/'}><span style={{ position: 'relative' }}><Icon size={21} aria-hidden />{to === '/messages' && !!n?.unread_messages && <span className="count" style={{ insetBlockStart: -7, insetInlineEnd: -13 }}>{n.unread_messages}</span>}</span>{label}</NavLink>)}<button onClick={() => setPanel('menu')}><LayoutGrid size={21} aria-hidden />More</button></nav>
    {panel === 'menu' && <Modal title={school.name} className="drawer" onClose={() => setPanel('')}><Nav onClick={() => setPanel('')} /></Modal>}
    {panel === 'schools' && <Modal title="Your schools" onClose={() => setPanel('')}><ul className="list" style={{ margin: '-8px -20px' }}>{schools.map((s) => <li key={s.id}><RouterLink to={`/s/${s.slug}`} aria-current={s.id === school.id || undefined} onClick={() => setPanel('')}><span className="brandmark" style={{ '--mark-bg': s.brand_color, '--mark': '#fff' } as any}><SchoolLogo school={s} /><span><b>{s.name}</b><span className="muted small">{s.id === school.id ? 'You are here' : s.roles.join(', ')}</span></span></span></RouterLink></li>)}</ul><div style={{ marginTop: 22 }}><RouterLink className="btn sm" to="/schools">All schools and sign out</RouterLink></div></Modal>}
    {panel === 'bell' && <Notifications onClose={() => setPanel('')} />}
    {status.syncing && <span className="sr" role="status">Sending saved changes</span>}
  </div>;
}
function Notifications({ onClose }: { onClose: () => void }) {
  const q = useGet('/notifications'), { tap } = useAct(), go = useGo();
  return <Modal title="Notifications" className="pop" onClose={onClose} footer={q.data?.unread ? <Button sm run={() => tap('POST', '/notifications/read')}>Mark all as read</Button> : undefined}>
    <Load q={q}>{(d) => (d.items.length ? <ul className="list" style={{ margin: '-18px -20px' }}>{d.items.map((x: any) => <li key={x.id}><a href={x.link ?? '#'} onClick={(e) => { e.preventDefault(); if (!x.read_at) void tap('POST', '/notifications/read', { id: x.id }); onClose(); if (x.link) go(x.link); }}><span className="grow"><span className={x.read_at ? '' : 'strong'}>{x.title}</span>{x.body && <span className="muted small" style={{ display: 'block' }}>{x.body}</span>}<span className="muted small">{ago(x.created_at)}</span></span>{!x.read_at && <span className="badge info">New</span>}</a></li>)}</ul> : <Empty title="Nothing new">You will see marks, notices and messages here.</Empty>)}</Load></Modal>;
}
/** Says plainly when what is on screen is old, or when work has not been sent yet. */
function StatusBar() {
  const s = useStatus(), [open, setOpen] = useState(false), failed = s.queue.filter((q) => q.error), waiting = s.queue.length - failed.length;
  if (s.online && !s.queue.length) return null;
  return <><div className={`notice ${failed.length ? 'bad' : s.online ? 'info' : ''}`} role="status">
    {!s.online && <><WifiOff size={17} aria-hidden /><span>No connection.{s.stale ? ` Showing what was saved at ${time(new Date(s.stale).toISOString())}.` : ''}</span></>}
    {!!waiting && <span>{waiting} {waiting === 1 ? 'change' : 'changes'} waiting to be sent.</span>}{!!failed.length && <span>{failed.length} {failed.length === 1 ? 'change was' : 'changes were'} refused.</span>}
    {!!s.queue.length && <button className="btn sm" onClick={() => setOpen(true)}>Review</button>}</div>
    {open && <Modal title="Changes on this device" onClose={() => setOpen(false)} footer={s.online && waiting ? <Button kind="main" run={flush}>Send now</Button> : undefined}><p className="muted small">These are kept here, encrypted, until they are sent. Signing out erases them.</p>
      <ul className="stack tight" style={{ marginTop: 12 }}>{s.queue.map((q) => <li key={q.id} className="row between"><div className="grow"><b>{q.label}</b><p className={q.error ? 'err' : 'muted small'}>{q.error ?? `Saved ${ago(new Date(q.at).toISOString())}`}</p></div>{q.error && <><Button sm run={() => retry(q.id)}>Try again</Button><Button sm kind="bad" run={() => discard(q.id)}>Discard</Button></>}</li>)}{!s.queue.length && <li>Everything has been sent.</li>}</ul></Modal>}</>;
}
