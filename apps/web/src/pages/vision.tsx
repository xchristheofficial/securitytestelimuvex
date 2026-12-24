import jsQR from 'jsqr';
import { Printer, ScanLine } from 'lucide-react';
import QR from 'qrcode';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Row } from '../lib/api.ts';
import { date, dateTime, label, name, time } from '../lib/format.ts';
import { useAct, useGet, useSchool } from '../lib/session.tsx';
import { toast } from '../ui/feedback.tsx';
import { FormModal } from '../ui/form.tsx';
import { Badge, Button, Confirm, Empty, Link, Load, PageHead, Panel, Segmented, Select, Table, Tabs, useFilters } from '../ui/kit.tsx';
import { classOptions } from './people.tsx';
import { CAMERA_SETTINGS, PRINT_LABEL, printPage } from '../lib/native.ts';

export function Vision() {
  const { can, today } = useSchool(), on = useScanningOn(), manage = can('vision.manage'), { f, set } = useFilters({ tab: 'log', on: today }), log = useGet<Row[]>(f('tab') === 'log' ? `/vision/events?on_date=${f('on')}` : null, { every: 30_000 });
  return <div className="stack"><PageHead title="Gate and ID cards" note="Attendance by ID card. ELIMUVEX reads the code on the card and never recognises faces.">{manage && <Link className="btn" to="/vision/cards">ID cards</Link>}{can('vision.scan') && <Link className="btn main" to="/vision/scan"><ScanLine size={17} aria-hidden />Scan cards</Link>}</PageHead>
    {!on && f('tab') === 'log' && <ScanningOff />}
    {manage && <Tabs tabs={[['log', 'Gate log'], ['settings', 'Settings'], ['consent', 'Consent register']]} value={f('tab')} onChange={(v) => set('tab', v)} />}
    {f('tab') === 'log' && <Panel flush title={`Gate log, ${date(f('on'))}`} actions={<input className="in short" type="date" aria-label="Day" max={today} value={f('on')} onChange={(e) => set('on', e.target.value)} />}><Load q={log}>{(l) => <Table caption="Gate log" rows={l} empty={<Empty title="No scans on this day" />} cols={[{ h: 'Student', cell: (e) => name(e) }, { h: 'Class', cell: (e) => e.class_name }, { h: 'Time', cell: (e) => time(e.at) }, { h: 'Direction', cell: (e) => <Badge kind={e.direction === 'in' ? 'good' : 'info'}>{e.direction === 'in' ? 'Arrived' : 'Left'}</Badge> }, { h: 'Where', cell: (e) => e.location }]} />}</Load></Panel>}
    {f('tab') === 'settings' && manage && <Capabilities />}{f('tab') === 'consent' && manage && <Consents />}</div>;
}
/** False only when the school is known to have scanning switched off, so a gate that has lost its connection keeps working. */
const useScanningOn = () => useGet('/vision').data?.capabilities.find((c: Row) => c.id === 'qr_attendance')?.enabled !== false;
const ScanningOff = () => <p className="notice warn"><b>ID card scanning is switched off for this school.</b> {useSchool().can('vision.manage') ? <Link to="/vision?tab=settings">Turn it on in Settings</Link> : 'Ask a school administrator to turn it on.'}</p>;
const ABOUT: Record<string, [string, string]> = {
  qr_attendance: ['ID card scanning', 'Staff scan the code printed on a student’s card. The picture stays on the scanning device; only the code is sent.'],
  biometric_attendance: ['Face or fingerprint attendance', 'Locked. The database refuses to turn this on until a validation for accuracy, bias, consent and data protection has been recorded for this server. No biometric software is included in ELIMUVEX today.'],
};
function Capabilities() {
  const q = useGet('/vision'), { tap } = useAct();
  return <Panel title="What Vision may do"><Load q={q}>{(d) => <div className="stack">{d.capabilities.map((c: Row) => <div key={c.id} className="row between"><div className="grow" style={{ minWidth: 220, maxWidth: '64ch' }}><b>{ABOUT[c.id]?.[0] ?? label(c.id)}</b> <Badge kind={c.enabled ? 'good' : undefined}>{c.locked ? 'Locked' : c.enabled ? 'On' : 'Off'}</Badge><p className="muted">{ABOUT[c.id]?.[1]}</p></div>{!c.locked && <Button run={() => tap('PATCH', `/vision/capabilities/${c.id}`, { enabled: !c.enabled }, c.enabled ? 'Turned off' : 'Turned on')}>{c.enabled ? 'Turn off' : 'Turn on'}</Button>}</div>)}<p className="muted">{d.cards} ID cards are in use.</p></div>}</Load></Panel>;
}
function Consents() {
  const q = useGet<Row[]>('/vision/consents'), { send } = useAct(), [open, setOpen] = useState(false), [student, setStudent] = useState<Row | null>(null);
  return <Panel title="Consent register" flush actions={<Button sm onClick={() => setOpen(true)}>Record a decision</Button>}><p className="muted" style={{ padding: '12px 16px' }}>What each guardian has decided about photos on ID cards and biometrics. Every decision is kept; the latest one counts.</p>
    <Load q={q}>{(l) => <Table caption="Consent decisions" rows={l} empty={<Empty title="No decisions recorded" />} cols={[{ h: 'Student', cell: (c) => name(c) }, { h: 'Guardian', cell: (c) => c.guardian }, { h: 'About', cell: (c) => (c.purpose === 'photo_on_id' ? 'Photo on ID card' : 'Biometric attendance') }, { h: 'Decision', cell: (c) => <Badge kind={c.decision === 'granted' ? 'good' : 'bad'}>{label(c.decision)}</Badge> }, { h: 'Evidence', cell: (c) => c.evidence }, { h: 'Recorded', cell: (c) => dateTime(c.recorded_at) }]} />}</Load>
    {open && <FormModal title="Whose decision is it?" action="Next" onClose={() => setOpen(false)} fields={[{ name: 'student_id', label: 'Student', type: 'student', required: true }]} submit={async (b) => setStudent(b)} />}
    {student && <ConsentForm id={student.student_id} onClose={() => setStudent(null)} send={send} />}</Panel>;
}
function ConsentForm({ id, onClose, send }: { id: string; onClose: () => void; send: ReturnType<typeof useAct>['send'] }) {
  const s = useGet(`/students/${id}`).data;
  if (!s) return null;
  return <FormModal title={`Consent for ${name(s)}`} action="Record decision" onClose={onClose} intro={!s.guardians?.length && <p className="notice warn">This student has no guardian on record. Add one first.</p>} fields={[{ name: 'guardian_id', label: 'Guardian', type: 'select', required: true, options: (s.guardians ?? []).map((g: Row) => [g.id, `${g.full_name}, ${g.relationship}`]) }, { name: 'purpose', label: 'About', type: 'select', required: true, options: [['photo_on_id', 'Photo on ID card'], ['biometric_attendance', 'Biometric attendance']], half: true }, { name: 'decision', label: 'Decision', type: 'select', required: true, options: [['granted', 'Granted'], ['refused', 'Refused'], ['withdrawn', 'Withdrawn']], half: true }, { name: 'evidence', label: 'Evidence', required: true, placeholder: 'Signed form dated 12 January, filed in the office' }]} submit={(b) => send('POST', '/vision/consents', { ...b, student_id: id }, 'Decision recorded')} />;
}

// ---- scanning. Frames are read on this device and thrown away; only the text in the code is sent.
export function Scan() {
  const { school } = useSchool(), on = useScanningOn(), { keep } = useAct(), video = useRef<HTMLVideoElement>(null), [dir, setDir] = useState<'in' | 'out'>('in'), [place, setPlace] = useState(() => localStorage.getItem('evx-gate') ?? ''), [cam, setCam] = useState<'off' | 'on' | string>('off'), [typed, setTyped] = useState(''), [last, setLast] = useState<Row | null>(null), [n, setN] = useState(0);
  const recent = useRef(new Map<string, number>()), state = useRef({ dir, place }); state.current = { dir, place };
  const read = useCallback(async (raw: string, typedIn = false) => {
    const code = raw.trim(), key = code + state.current.dir, seen = recent.current.get(key);
    // The camera sees the same card many times a second.
    if (!code || (!typedIn && seen && Date.now() - seen < 8000)) return;
    recent.current.set(key, Date.now());
    if (!code.startsWith('EVX1.')) { setLast({ bad: 'That is not an ELIMUVEX ID card.' }); navigator.vibrate?.([80, 60, 80]); return; }
    const r = await keep('POST', '/vision/scan', { code, direction: state.current.dir, scanned_at: new Date().toISOString(), location: state.current.place || null }, 'Card scan', 'Scanned');
    if (!r) { setLast({ bad: 'Not accepted. See the message on screen.' }); navigator.vibrate?.([80, 60, 80]); return; }
    navigator.vibrate?.(60); setN((x) => x + 1); setLast(r.queued ? { queued: true } : { ...r.data, direction: state.current.dir });
  }, [keep]);
  const latest = useRef(read); latest.current = read;
  useEffect(() => {
    if (cam !== 'on') return;
    let stream: MediaStream | undefined, timer = 0, live = true;
    const canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true })!;
    const tick = () => {
      const v = video.current;
      if (!live) return;
      if (v && v.readyState >= 2 && v.videoWidth) {
        const k = Math.min(1, 640 / v.videoWidth); canvas.width = Math.round(v.videoWidth * k); canvas.height = Math.round(v.videoHeight * k);
        g.drawImage(v, 0, 0, canvas.width, canvas.height);
        const hit = jsQR(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' });
        if (hit?.data) void latest.current(hit.data);
      }
      timer = window.setTimeout(tick, 140);
    };
    void (async () => {
      try {
        if (!navigator.mediaDevices) throw new Error('insecure');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
        if (!live) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.current!.srcObject = stream; await video.current!.play(); tick();
      } catch (e) {
        const why = (e as Error).name;
        if (live) setCam(why === 'NotAllowedError' ? `Camera access is blocked. Allow it in ${CAMERA_SETTINGS}, or type the code below.` : why === 'NotFoundError' ? 'No camera was found. Use a USB scanner or type the code below.' : 'The camera could not start. It needs a secure (https) address. You can type the code below.');
      }
    })();
    return () => { live = false; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [cam]);
  return <div className="stack"><PageHead back={['/vision', 'Gate and ID cards']} title="Scan cards" note={n ? `${n} scanned since you opened this page` : undefined}><Segmented name="dir" label="Direction" value={dir} onChange={setDir} options={[['in', 'Arriving'], ['out', 'Leaving']]} /></PageHead>
    {!on ? <ScanningOff /> : <div className="split"><div className="stack">
      <div className="camera">{cam === 'on' ? <><video ref={video} muted playsInline aria-label="Camera" /><div className="frame" aria-hidden /></> : <div><p>{cam === 'off' ? 'Point the camera at the code on the card. Pictures are not saved or sent.' : cam}</p><Button kind="main" onClick={() => setCam('on')}>{cam === 'off' ? 'Start camera' : 'Try again'}</Button></div>}</div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void read(typed, true); setTyped(''); }}><input className="in grow" aria-label="Card code" placeholder="Card code, from a USB scanner or typed" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} /><Button type="submit" disabled={!typed.trim()}>Enter</Button></form>
      <div className="field"><label htmlFor="place">This gate or door <span className="muted">(optional)</span></label><input id="place" className="in" maxLength={60} value={place} onChange={(e) => { setPlace(e.target.value); localStorage.setItem('evx-gate', e.target.value); }} /></div></div>
      <div aria-live="assertive">{!last ? <Panel title="Last card"><p className="muted">The student’s name appears here after each scan.</p></Panel> : last.bad ? <p className="notice bad"><b>{last.bad}</b></p> : last.queued ? <p className="notice warn"><b>Saved on this device.</b> You are offline, so the card has not been checked. Look at the name on the card yourself.</p>
        : <Panel title={last.duplicate ? 'Already scanned' : last.direction === 'in' ? 'Arrived' : 'Leaving'}><p style={{ fontSize: '1.7rem', fontWeight: 700, lineHeight: 1.2 }}>{name(last.student)}</p><p className="muted">{last.student.class_name ?? 'No class'}, {last.student.admission_no}, {time(last.at)}</p>
          {last.direction === 'out' && <><h3 style={{ marginTop: 18 }}>May be collected by</h3>{last.collectors.length ? <ul className="stack tight" style={{ marginTop: 8 }}>{last.collectors.map((c: Row) => <li key={c.full_name}><b>{c.full_name}</b>, {c.relationship}{c.phone && <>, <a href={`tel:${c.phone}`}>{c.phone}</a></>}</li>)}</ul> : <p className="notice bad" style={{ marginTop: 8 }}>Nobody is listed as allowed to collect this child. Check with {school.name}’s office.</p>}</>}</Panel>}</div></div>}</div>;
}

// ---- ID cards
export function Cards() {
  const { school } = useSchool(), { f, set } = useFilters(), a = useGet('/academics').data, classes = classOptions(a?.classes), cls = f('class_id') || classes[0]?.[0] || '', q = useGet<Row[]>(cls ? `/vision/cards?class_id=${cls}` : null), { send, tap } = useAct(), [img, setImg] = useState<Record<string, string>>({}), [ask, setAsk] = useState<Row | null>(null), issued = (q.data ?? []).filter((c) => c.code), missing = (q.data ?? []).length - issued.length;
  const codes = issued.map((c) => c.code).join();
  useEffect(() => { let live = true; void Promise.all(codes.split(',').filter(Boolean).map(async (c) => [c, await QR.toDataURL(c, { margin: 1, width: 260, errorCorrectionLevel: 'M' })] as const)).then((x) => { if (live) setImg(Object.fromEntries(x)); }); return () => { live = false; }; }, [codes]);
  const replace = async (c: Row) => { try { await send('POST', '/vision/cards', { student_ids: [c.student_id], replace: true }, 'New card ready to print. The old one no longer works.'); setAsk(null); } catch (e) { toast((e as Error).message, 'bad'); } };
  return <div className="stack"><PageHead back={['/vision', 'Gate and ID cards']} title="ID cards">{!!classes.length && <Select label="Class" value={cls} onChange={(v) => set('class_id', v)} options={classes} />}{missing > 0 && <Button kind={issued.length ? undefined : 'main'} run={() => tap('POST', '/vision/cards', { class_id: cls }, 'Cards issued')}>Issue {missing} {missing === 1 ? 'card' : 'cards'}</Button>}{issued.length > 0 && <Button kind="main" icon={<Printer size={17} />} onClick={printPage}>{PRINT_LABEL}</Button>}</PageHead>
    {a && !classes.length && <Panel><Empty title="Add a class first" /></Panel>}
    {cls && <Load q={q}>{(l) => !l.length ? <Panel><Empty title="No students in this class" /></Panel> : <><p className="muted noprint">The code holds a random number signed by this server. It contains no name or personal details, and a cancelled card stops working at once.</p>
      <div className="idcards">{issued.map((c) => <div key={c.card_id}><div className="idcard"><div className="band">{school.name}</div><div className="who"><b>{name(c)}</b><p>{c.class_name}</p><p className="code">{c.admission_no}</p>{school.phone && <p className="small">If found, call {school.phone}</p>}</div>{img[c.code] && <img src={img[c.code]} alt={`Code for ${name(c)}`} />}</div><div className="row noprint" style={{ marginTop: 6 }}><Button sm onClick={() => setAsk({ ...c, kind: 'replace' })}>Replace</Button><Button sm kind="plain" onClick={() => setAsk({ ...c, kind: 'cancel' })}>Cancel card</Button></div></div>)}</div>
      {missing > 0 && <Panel title="No card yet" className="noprint"><p>{l.filter((c) => !c.code).map((c) => name(c)).join(', ')}</p></Panel>}</>}</Load>}
    {ask && <Confirm bad title={ask.kind === 'replace' ? `Replace ${name(ask)}’s card?` : `Cancel ${name(ask)}’s card?`} action={ask.kind === 'replace' ? 'Replace card' : 'Cancel card'} onClose={() => setAsk(null)} onYes={async () => (ask.kind === 'replace' ? replace(ask) : void (await tap('DELETE', `/vision/cards/${ask.card_id}`, undefined, 'Card cancelled')))}>The card they have now will stop working straight away.</Confirm>}</div>;
}
