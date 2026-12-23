import { Component, Suspense, lazy, type ComponentType, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router';
import type { Permission } from '@elimuvex/shared';
import { SchoolProvider, useSchool, useSession } from './lib/session.tsx';
import { Shell } from './shell.tsx';
import { Empty, Skeleton } from './ui/kit.tsx';
import { Account } from './pages/account.tsx';
import { Apply, ChangePassword, Forgot, Invite, Login, NewSchool, Register, Reset, SchoolProblem, Schools } from './pages/gate.tsx';

const from = (load: () => Promise<any>, name: string) => lazy(async () => ({ default: (await load())[name] as ComponentType }));
const home = () => import('./pages/home.tsx'), people = () => import('./pages/people.tsx'), attendance = () => import('./pages/attendance.tsx'), learning = () => import('./pages/learning.tsx'), quiz = () => import('./pages/quiz.tsx');
const exams = () => import('./pages/exams.tsx'), finance = () => import('./pages/finance.tsx'), hr = () => import('./pages/hr.tsx'), comms = () => import('./pages/comms.tsx'), campus = () => import('./pages/campus.tsx'), vision = () => import('./pages/vision.tsx'), setup = () => import('./pages/setup.tsx'), admin = () => import('./pages/admin.tsx');

/** path, page, and the permissions that open it (any one). None listed means every member; the server decides what they see. */
const PAGES: [string, ComponentType, Permission[]?][] = [
  ['', from(home, 'Home')],
  ['students', from(people, 'Students')], ['students/:id', from(people, 'Student')], ['admissions', from(people, 'Admissions'), ['admissions.manage']],
  ['attendance', from(attendance, 'Attendance'), ['attendance.take', 'attendance.manage', 'leadership.dashboard', 'staff.read', 'staff.write']], ['attendance/:classId', from(attendance, 'Register'), ['attendance.take', 'attendance.manage']],
  ['timetable', from(learning, 'Timetable')], ['courses', from(learning, 'Courses')], ['courses/:id', from(learning, 'Course')], ['courses/:id/lessons/new', from(learning, 'LessonEditor')], ['lessons/:id', from(learning, 'Lesson')], ['lessons/:id/edit', from(learning, 'LessonEditor')], ['assignments/:id', from(learning, 'Assignment')],
  ['quizzes/:id', from(quiz, 'Quiz')], ['attempts/:id', from(quiz, 'Attempt')],
  ['exams', from(exams, 'Exams')], ['exams/:id', from(exams, 'Exam')], ['exams/:id/results/:classId', from(exams, 'Results')], ['exams/:id/report/:studentId', from(exams, 'Report')], ['papers/:id', from(exams, 'MarkSheet')],
  ['finance', from(finance, 'Finance')], ['finance/invoices/:id', from(finance, 'Invoice')],
  ['staff', from(hr, 'Staff'), ['staff.read']], ['staff/:id', from(hr, 'StaffMember'), ['staff.read']], ['leave', from(hr, 'Leave')],
  ['messages', from(comms, 'Messages')], ['messages/:id', from(comms, 'Conversation')], ['announcements', from(comms, 'Announcements')], ['calendar', from(comms, 'Calendar')],
  ['library', from(campus, 'Library')], ['transport', from(campus, 'Transport')], ['transport/trips/:id', from(campus, 'Trip'), ['transport.manage']], ['behaviour', from(campus, 'Behaviour')], ['visitors', from(campus, 'Visitors'), ['visitors.manage']],
  ['safeguarding', from(campus, 'Safeguarding')], ['safeguarding/:id', from(campus, 'Case'), ['safeguarding.manage']],
  ['vision', from(vision, 'Vision'), ['vision.scan', 'vision.manage']], ['vision/scan', from(vision, 'Scan'), ['vision.scan']], ['vision/cards', from(vision, 'Cards'), ['vision.manage']],
  ['setup', from(setup, 'Setup'), ['academics.manage']],
  ['access', from(admin, 'Access'), ['users.manage', 'roles.manage']], ['settings', from(admin, 'Settings'), ['school.manage', 'data.export']], ['audit', from(admin, 'Audit'), ['audit.read']],
];
const Allowed = ({ perms, children }: { perms?: Permission[]; children: ReactNode }) => (!perms || useSchool().can(...perms) ? children : <Empty title="You do not have access to this page">Ask a school administrator if you need it for your work.</Empty>);

function InSchool() {
  const { slug = '' } = useParams(), { pathname } = useLocation();
  return <SchoolProvider key={slug} slug={slug} fallback={(e) => (e ? <SchoolProblem error={e} /> : <div style={{ maxWidth: 700, margin: '12vh auto' }}><Skeleton rows={7} /></div>)}>
    <Shell><Boundary key={pathname}><Suspense fallback={<Skeleton rows={7} />}><Routes>
      {PAGES.map(([path, Page, perms]) => <Route key={path} path={path} element={<Allowed perms={perms}><Page /></Allowed>} />)}
      <Route path="*" element={<Empty title="There is no page here">The link may be old, or typed incorrectly.</Empty>} />
    </Routes></Suspense></Boundary></Shell></SchoolProvider>;
}
/** One broken page must not take the navigation down with it. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() { return this.state.error ? <Empty title="This page stopped working" action={<button className="btn" onClick={() => location.reload()}>Reload</button>}>Your saved work is safe. If it happens again, tell your school office what you were doing.</Empty> : this.props.children; }
}

export function App() {
  const { user, schools, ready } = useSession(), at = useLocation();
  if (!ready) return <div style={{ maxWidth: 700, margin: '12vh auto' }}><Skeleton /></div>;
  if (user?.must_change_password) return <ChangePassword />;
  const last = localStorage.getItem('evx-school'), go = schools.find((s) => s.slug === last) ?? (schools.length === 1 ? schools[0] : undefined);
  const next = new URLSearchParams(at.search).get('next');
  const landing = next?.startsWith('/s/') ? next : go ? `/s/${go.slug}` : '/schools';
  return <Routes>
    <Route path="/invite/:token" element={<Invite />} />
    <Route path="/reset/:token" element={<Reset />} />
    <Route path="/apply/:slug" element={<Apply />} />
    {!user ? <>
      <Route path="/login" element={<Login />} /><Route path="/register" element={<Register />} /><Route path="/forgot" element={<Forgot />} />
      <Route path="*" element={<Navigate replace to={at.pathname === '/' ? '/login' : `/login?next=${encodeURIComponent(at.pathname + at.search)}`} />} />
    </> : <>
      <Route path="/s/:slug/*" element={<InSchool />} />
      <Route path="/schools" element={<Schools />} /><Route path="/schools/new" element={<NewSchool />} /><Route path="/account" element={<Account />} />
      <Route path="*" element={<Navigate replace to={landing} />} />
    </>}
  </Routes>;
}
