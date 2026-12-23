import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import QR from 'qrcode';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { get, write, type Row } from '../lib/api.ts';
import { ago } from '../lib/format.ts';
import { installed, useInstall } from '../lib/pwa.ts';
import { setTheme, themeChoice, useSession } from '../lib/session.tsx';
import { toast } from '../ui/feedback.tsx';
import { FormModal } from '../ui/form.tsx';
import { Badge, Button, Load, Modal, Panel, Segmented } from '../ui/kit.tsx';

export function device(ua: string | null, kind: string) {
  const os = /Android/.test(ua ?? '') ? 'Android' : /iPhone|iPad/.test(ua ?? '') ? 'iPhone or iPad' : /Windows/.test(ua ?? '') ? 'Windows' : /Mac OS/.test(ua ?? '') ? 'Mac' : /Linux/.test(ua ?? '') ? 'Linux' : 'Unknown device';
  return `${kind === 'bearer' ? 'ELIMUVEX app' : /Edg\//.test(ua ?? '') ? 'Edge' : /Firefox/.test(ua ?? '') ? 'Firefox' : /Chrome/.test(ua ?? '') ? 'Chrome' : /Safari/.test(ua ?? '') ? 'Safari' : 'Browser'} on ${os}`;
}
export function Account() {
  const { user, reload, signOut } = useSession(), qc = useQueryClient(), install = useInstall();
  const [open, setOpen] = useState(''), [theme, pick] = useState(themeChoice()), [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null), [codes, setCodes] = useState<string[] | null>(null);
  const sessions = useQuery<Row[]>({ queryKey: ['sessions'], queryFn: () => get('/api/v1/auth/sessions', '') });
  useEffect(() => { document.title = 'Your account · ELIMUVEX'; }, []);
  const back = localStorage.getItem('evx-school');
  return <main className="stack" style={{ maxWidth: 760 }}>
    <div className="head"><div><Link className="back" to={back ? `/s/${back}` : '/schools'}><ArrowLeft size={15} aria-hidden />Back to school</Link><h1>Your account</h1><p>{user!.full_name}, {user!.email ?? user!.username}</p></div><Button onClick={() => void signOut()}>Sign out</Button></div>
    <Panel title="Signing in"><div className="stack tight">
      <div className="row between"><div><b>Password</b><p className="muted small">Changing it signs out your other devices.</p></div><Button sm onClick={() => setOpen('password')}>Change password</Button></div>
      <div className="row between"><div><b>Two-step sign-in</b> {user!.mfa_enabled ? <Badge kind="good">On</Badge> : <Badge>Off</Badge>}<p className="muted small">A code from an app on your phone, as well as your password.</p></div>
        {user!.mfa_enabled ? <Button sm onClick={() => setOpen('mfa-off')}>Turn off</Button> : <Button sm run={async () => { try { setSetup(await write('POST', '/api/v1/auth/mfa/setup')); } catch (e) { toast((e as Error).message, 'bad'); } }}>Turn on</Button>}</div></div></Panel>
    <Panel title="Where you are signed in" flush><Load q={sessions} rows={2}>{(l) => <ul className="list">{l.map((s) => <li key={s.id}><div className="item"><div className="grow"><b>{device(s.user_agent, s.kind)}</b><p className="muted small">{s.current ? 'This device' : `Last used ${ago(s.last_seen_at)}`}</p></div>{!s.current && <Button sm run={async () => { await write('DELETE', `/api/v1/auth/sessions/${s.id}`); toast('That device is signed out'); await qc.invalidateQueries({ queryKey: ['sessions'] }); }}>Sign out</Button>}</div></li>)}</ul>}</Load></Panel>
    <Panel title="This device"><div className="stack tight">
      <div className="row between"><b>Appearance</b><Segmented name="theme" label="Appearance" value={theme} onChange={(t) => { pick(t); setTheme(t); }} options={[['system', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']]} /></div>
      {!installed() && <div className="row between"><div><b>Install ELIMUVEX</b><p className="muted small">{install ? 'Opens in its own window, and starts without a connection.' : /iPhone|iPad/.test(navigator.userAgent) ? 'In Safari, tap Share, then Add to Home Screen.' : 'Use your browser’s menu and choose Install or Add to Home screen.'}</p></div>{install && <Button sm run={install}>Install</Button>}</div>}</div></Panel>
    {open === 'password' && <FormModal title="Change password" onClose={() => setOpen('')} fields={[{ name: 'current_password', label: 'Current password', type: 'password', required: true }, { name: 'new_password', label: 'New password', type: 'password', required: true, auto: 'new-password', hint: 'At least 12 characters.' }]} submit={async (b) => { await write('POST', '/api/v1/auth/password', b); toast('Password changed'); }} />}
    {open === 'mfa-off' && <FormModal title="Turn off two-step sign-in" action="Turn off" onClose={() => setOpen('')} fields={[{ name: 'password', label: 'Your password', type: 'password', required: true }]} submit={async (b) => { await write('POST', '/api/v1/auth/mfa/disable', b); await reload(); toast('Two-step sign-in is off'); }} />}
    {setup && <FormModal title="Turn on two-step sign-in" action="Turn on" onClose={() => setSetup(null)} intro={<Secret {...setup} />} fields={[{ name: 'code', label: 'Code shown in the app', required: true, auto: 'one-time-code' }]} submit={async (b) => { setCodes((await write('POST', '/api/v1/auth/mfa/enable', b)).recovery_codes); await reload(); }} />}
    {codes && <Modal title="Save your recovery codes" onClose={() => setCodes(null)} footer={<><Button run={() => navigator.clipboard.writeText(codes.join('\n')).then(() => toast('Copied'))}>Copy codes</Button><Button kind="main" onClick={() => setCodes(null)}>I have saved them</Button></>}><p>Each code works once if you lose your phone. They will not be shown again.</p><ul className="cols code" style={{ marginTop: 14 }}>{codes.map((c) => <li key={c}>{c}</li>)}</ul></Modal>}
  </main>;
}
function Secret({ secret, uri }: { secret: string; uri: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { void QR.toDataURL(uri, { margin: 1, width: 200 }).then(setSrc); }, [uri]);
  return <div className="stack tight"><p>Scan this with an authenticator app such as Google Authenticator, Microsoft Authenticator or 1Password.</p>{src && <img src={src} alt="QR code for your authenticator app" width={200} height={200} />}<p className="small">Cannot scan it? Type this key: <b className="code">{secret.match(/.{1,4}/g)!.join(' ')}</b></p></div>;
}
