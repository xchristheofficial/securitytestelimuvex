import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { GENDERS } from '@elimuvex/shared';
import { ApiError, get, write, type Row } from '../lib/api.ts';
import { CURRENCY_OF, countries, currencies, homeCountry, timezones } from '../lib/countries.ts';
import { label } from '../lib/format.ts';
import { useSession } from '../lib/session.tsx';
import { SchoolLogo } from '../ui/files.tsx';
import { Fields, useForm, type Field } from '../ui/form.tsx';
import { Button, Empty, Mark, Skeleton } from '../ui/kit.tsx';

const Wordmark = () => <div className="wordmark"><Mark />ELIMUVEX</div>;
function Gate({ title, note, children, wide, about }: { title: string; note?: ReactNode; children: ReactNode; wide?: boolean; about?: boolean }) {
  useEffect(() => { document.title = `${title} · ELIMUVEX`; }, [title]);
  return <div className={`gate ${about ? 'two' : ''}`}><main className={`card ${wide ? 'wide' : ''}`}><Wordmark /><div><h1>{title}</h1>{note && <p className="muted" style={{ marginTop: 6 }}>{note}</p>}</div>{children}</main>
    {about && <aside aria-label="About ELIMUVEX"><h2>The whole school, on one timetable.</h2><ul>
      <li><b>Learning</b>Lessons, assignments, quizzes and exams, from the first draft to the report card.</li>
      <li><b>Campus</b>Admissions, registers, fees, staff, library, transport and safeguarding.</li>
      <li><b>Vision</b>ID card scanning at the gate. Decoded on the device, so no photo ever leaves it.</li></ul></aside>}</div>;
}
const Submit = ({ busy, children }: { busy: boolean; children: ReactNode }) => <Button kind="main" type="submit" disabled={busy}>{children}</Button>;

export function Login() {
  const { accept } = useSession(), [step, setStep] = useState(false);
  const config = useQuery({ queryKey: ['config'], queryFn: () => get('/api/v1/public/config', '') }).data;
  const fields: Field[] = [
    { name: 'identifier', label: 'Email or username', required: true, auto: 'username' }, { name: 'password', label: 'Password', type: 'password', required: true },
    ...(step ? [{ name: 'code', label: 'Sign-in code', required: true, auto: 'one-time-code', hint: 'The 6-digit code from your authenticator app, or a recovery code.' } as Field] : []),
  ];
  const form = useForm(fields, { code: '' }, async (b) => {
    try { await accept(await write('POST', '/api/v1/auth/login', b)); } catch (e) {
      if (e instanceof ApiError && e.code === 'code_required') { setStep(true); return; }
      if (e instanceof ApiError && e.code === 'bad_code') throw new ApiError(422, e.code, e.message, [{ path: 'code', message: e.message }]);
      throw e;
    }
  });
  useEffect(() => { if (step) form.root.current?.querySelectorAll('input')[2]?.focus(); }, [step]);
  return <Gate title="Sign in" about><form ref={form.root} className="form" noValidate onSubmit={form.onSubmit}><Fields form={form} /><Submit busy={form.busy}>Sign in</Submit></form>
    <div className="stack tight small">{config?.email && <Link to="/forgot">I forgot my password</Link>}{config && !config.email && <span className="muted">Forgot your password? Your school office can reset it.</span>}{config?.school_signup && <span>New to ELIMUVEX? <Link to="/register">Set up your school</Link></span>}</div></Gate>;
}

const slugOf = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
const schoolFields = (): Field[] => [
  { name: 'name', label: 'School name', required: true, auto: 'organization' },
  { name: 'slug', label: 'Web address', required: true, hint: 'Used in links and student usernames, for example amina@green-hill. It cannot be changed later.' },
  { name: 'country', label: 'Country', type: 'select', options: countries(), required: true, half: true }, { name: 'currency', label: 'Currency for fees', type: 'select', options: currencies(), required: true, half: true },
  { name: 'timezone', label: 'Time zone', type: 'select', options: timezones(), required: true },
];
const startSchool = () => { const country = homeCountry(); return { name: '', slug: '', country, currency: CURRENCY_OF[country] ?? '', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }; };
/** Fill in what can be worked out, until the person changes it themselves. */
function useFollow(form: ReturnType<typeof useForm>) {
  const { name, country } = form.values, [auto, setAuto] = useState('');
  useEffect(() => { if (form.values.slug === auto) { form.set('slug', slugOf(name)); setAuto(slugOf(name)); } }, [name]);
  useEffect(() => { if (CURRENCY_OF[country]) form.set('currency', CURRENCY_OF[country]); }, [country]);
}
export function Register() {
  const { accept } = useSession(), nav = useNavigate();
  const [fields] = useState<Field[]>(() => [...schoolFields(), { name: 'full_name', label: 'Your name', required: true, auto: 'name' }, { name: 'email', label: 'Your email', type: 'email', required: true, auto: 'email' }, { name: 'password', label: 'Choose a password', type: 'password', required: true, auto: 'new-password', hint: 'At least 12 characters. A short sentence works well.' }]);
  const form = useForm(fields, startSchool(), async ({ full_name, email, password, ...school }) => { const r = await write('POST', '/api/v1/auth/register', { school, user: { full_name, email, password } }); await accept(r); nav(`/s/${r.school.slug}`, { replace: true }); });
  useFollow(form);
  return <Gate title="Set up your school" note="You become the school owner. You can invite everyone else once you are in." wide><form ref={form.root} className="form" noValidate onSubmit={form.onSubmit}><Fields form={form} /><Submit busy={form.busy}>Create school</Submit></form><p className="small">Already have an account? <Link to="/login">Sign in</Link></p></Gate>;
}
export function NewSchool() {
  const { reload } = useSession(), nav = useNavigate(), [fields] = useState(schoolFields);
  const form = useForm(fields, startSchool(), async (b) => { const s = await write('POST', '/api/v1/schools', b); await reload(); nav(`/s/${s.slug}`, { replace: true }); });
  useFollow(form);
  return <Gate title="Add another school" note="It is completely separate: its own people, records, roles and settings." wide><form ref={form.root} className="form" noValidate onSubmit={form.onSubmit}><Fields form={form} /><div className="row"><Submit busy={form.busy}>Create school</Submit><Link className="btn" to="/schools">Cancel</Link></div></form></Gate>;
}
export function Forgot() {
  const [sent, setSent] = useState(false);
  const form = useForm([{ name: 'email', label: 'Email', type: 'email', required: true, auto: 'email' }], {}, async (b) => { await write('POST', '/api/v1/auth/forgot', b); setSent(true); });
  return <Gate title="Reset your password">{sent ? <p>If that email has an account, a link is on its way. It works for one hour.</p> : <form ref={form.root} className="form" noValidate onSubmit={form.onSubmit}><Fields form={form} /><Submit busy={form.busy}>Email me a link</Submit></form>}<Link className="small" to="/login">Back to sign in</Link></Gate>;
}
export function Reset() {
  const { token } = useParams(), [done, setDone] = useState(false);
  const form = useForm([{ name: 'password', label: 'New password', type: 'password', required: true, auto: 'new-password', hint: 'At least 12 characters.' }], {}, async (b) => { await write('POST', `/api/v1/auth/reset/${token}`, b); setDone(true); });
  return <Gate title="Choose a new password">{done ? <p>Your password is changed and every device has been signed out. <Link to="/login">Sign in</Link></p> : <form ref={form.root} className="form" noValidate onSubmit={form.onSubmit}><Fields form={form} /><Submit busy={form.busy}>Save password</Submit></form>}</Gate>;
}
export function ChangePassword() {
  const { reload, signOut } = useSession();
  const form = useForm([{ name: 'current_password', label: 'Password you were given', type: 'password', required: true }, { name: 'new_password', label: 'Your new password', type: 'password', required: true, auto: 'new-password', hint: 'At least 12 characters. Nobody at school can see it.' }], {}, async (b) => { await write('POST', '/api/v1/auth/password', b); await reload(); });
  return <Gate title="Choose your own password" note="The one you were given only works once."><form ref={form.root} className="form" noValidate onSubmit={form.onSubmit}><Fields form={form} /><Submit busy={form.busy}>Save and continue</Submit></form><Button kind="plain" onClick={() => void signOut()}>Sign out</Button></Gate>;
}
export function Invite() {
  const { token } = useParams(), { accept } = useSession(), nav = useNavigate(), [step, setStep] = useState(false);
  const q = useQuery({ queryKey: ['invite', token], queryFn: () => get(`/api/v1/auth/invitations/${token}`, ''), staleTime: Infinity });
  const i: Row | undefined = q.data;
  const fields: Field[] = !i ? [] : [...(i.has_account ? [] : [{ name: 'full_name', label: 'Your name', required: true, auto: 'name' } as Field]), { name: 'password', label: i.has_account ? 'Your ELIMUVEX password' : 'Choose a password', type: 'password', required: true, auto: i.has_account ? 'current-password' : 'new-password', hint: i.has_account ? `The one you already use with ${i.email}.` : 'At least 12 characters.' }, ...(step ? [{ name: 'code', label: 'Sign-in code', required: true, auto: 'one-time-code' } as Field] : [])];
  const form = useForm(fields, { code: '', password: '', full_name: '' }, async (b) => {
    try { const r = await write('POST', `/api/v1/auth/invitations/${token}/accept`, b); await accept(r); nav(`/s/${r.school.slug}`, { replace: true }); } catch (e) { if (e instanceof ApiError && e.code === 'code_required') { setStep(true); return; } throw e; }
  });
  useEffect(() => { if (i && !form.values.full_name) form.set('full_name', i.full_name); }, [i]);
  if (q.error) return <Gate title="This invitation does not work"><p>{q.error.message}</p><Link to="/login">Go to sign in</Link></Gate>;
  if (!i) return <Gate title="Opening your invitation"><Skeleton rows={3} /></Gate>;
  return <Gate title={`Join ${i.school_name}`} note={i.email}><form ref={form.root} className="form" noValidate onSubmit={form.onSubmit}><Fields form={form} /><Submit busy={form.busy}>Join school</Submit></form></Gate>;
}

export function Schools() {
  const { schools, signOut } = useSession();
  const config = useQuery({ queryKey: ['config'], queryFn: () => get('/api/v1/public/config', '') }).data;
  return <Gate title={schools.length ? 'Choose a school' : 'No school yet'} note={schools.length ? undefined : 'Your account is ready, but no school has given it access. Ask your school for an invitation.'}>
    {!!schools.length && <ul className="panel list">{schools.map((s) => <li key={s.id}><Link to={`/s/${s.slug}`}><span className="brandmark" style={{ '--mark-bg': s.brand_color } as any}><SchoolLogo school={s} /><span><b>{s.name}</b><span className="muted small">{s.roles.join(', ')}</span></span></span></Link></li>)}</ul>}
    <div className="row">{config?.school_signup && <Link className="btn" to="/schools/new">Add another school</Link>}<Link className="btn" to="/account">Your account</Link><Button kind="plain" onClick={() => void signOut()}>Sign out</Button></div></Gate>;
}
export function SchoolProblem({ error }: { error: Error }) {
  const mfa = error instanceof ApiError && error.code === 'mfa_required';
  return <Gate title={mfa ? 'Two-step sign-in needed' : 'This school cannot be opened'} note={error.message}><div className="row">{mfa ? <Link className="btn main" to="/account">Turn it on</Link> : <Button kind="main" onClick={() => location.reload()}>Try again</Button>}<Link className="btn" to="/schools">Your schools</Link></div></Gate>;
}

export function Apply() {
  const { slug } = useParams(), [ref, setRef] = useState('');
  const q = useQuery({ queryKey: ['apply', slug], queryFn: () => get(`/api/v1/public/schools/${slug}`, '') }), s: Row | undefined = q.data;
  const fields: Field[] = [
    { name: 'first_name', label: 'Child’s first name', required: true, half: true }, { name: 'last_name', label: 'Child’s last name', required: true, half: true },
    { name: 'date_of_birth', label: 'Date of birth', type: 'date', required: true, half: true }, { name: 'gender', label: 'Gender', type: 'select', options: GENDERS.map((g) => [g, g === 'undisclosed' ? 'Prefer not to say' : label(g)]), required: true, half: true },
    { name: 'grade_level_id', label: 'Applying for', type: 'select', options: (s?.grade_levels ?? []).map((g: Row) => [g.id, g.name]), required: true, half: true }, { name: 'previous_school', label: 'Current or last school', half: true },
    { name: 'guardian_name', label: 'Your name', required: true, half: true, auto: 'name' }, { name: 'guardian_relationship', label: 'Your relationship to the child', required: true, half: true, placeholder: 'Mother, uncle, guardian…' },
    { name: 'guardian_phone', label: 'Your phone', type: 'tel', required: true, half: true, auto: 'tel' }, { name: 'guardian_email', label: 'Your email', type: 'email', half: true, auto: 'email' }, { name: 'message', label: 'Anything the school should know', type: 'textarea' },
  ];
  const form = useForm(fields, { gender: 'undisclosed' }, async (b) => { setRef((await write('POST', `/api/v1/public/schools/${slug}/applications`, b)).reference); });
  if (q.error) return <Gate title="School not found"><p>Check the address you were given.</p></Gate>;
  if (!s) return <Gate title="Admissions"><Skeleton /></Gate>;
  if (ref) return <Gate title="Application received" note={s.name}><p>Your reference is <b className="code">{ref}</b>. Write it down. The school will contact you on the phone number you gave.</p></Gate>;
  if (!s.admissions_open || !s.grade_levels.length) return <Gate title={s.name}><Empty title="Online applications are closed">Contact the school directly to ask about places.</Empty></Gate>;
  return <Gate title={`Apply to ${s.name}`} note={s.motto} wide><form ref={form.root} className="form" noValidate onSubmit={form.onSubmit}><Fields form={form} /><Submit busy={form.busy}>Send application</Submit><p className="hint">Only this school’s admissions staff can read what you send.</p></form></Gate>;
}
