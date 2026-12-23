import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ApiError, get, type Row } from '../lib/api.ts';
import { currency, fromLocal, localParts, moneyInput, name as fullName, parseMoney } from '../lib/format.ts';
import { useSchool } from '../lib/session.tsx';
import { Button, Modal } from './kit.tsx';

type Opt = [string, string];
export interface Field {
  name: string; label: string; type?: 'text' | 'textarea' | 'number' | 'money' | 'date' | 'time' | 'datetime' | 'select' | 'checks' | 'checkbox' | 'email' | 'tel' | 'url' | 'color' | 'password' | 'student';
  options?: Opt[]; required?: boolean; hint?: string; half?: boolean; placeholder?: string; rows?: number; min?: number; max?: number; step?: string; none?: string; auto?: string; show?: (v: Row) => boolean;
}
const START: Record<string, unknown> = { checks: [], checkbox: false };
/** Stored value → what the control shows. */
const load = (f: Field, v: any) => (v === null || v === undefined ? (START[f.type ?? ''] ?? '') : f.type === 'money' ? moneyInput(v) : f.type === 'datetime' ? localParts(v) : f.type === 'number' ? String(v) : v);
/** What the control shows → what the API expects. Throws a message a person can act on. */
function save(f: Field, v: any): unknown {
  if (f.type === 'checks' || f.type === 'checkbox') return v;
  if (v === '') return f.type === 'textarea' || f.type === 'text' || !f.type ? (f.required ? '' : null) : null;
  if (f.type === 'number') return Number(v);
  if (f.type === 'money') { const m = parseMoney(v); if (m === null) throw new Error(`Enter an amount in ${currency()}, for example ${moneyInput(150000)}`); return m; }
  if (f.type === 'datetime') return fromLocal(v);
  return v;
}

export function useForm(fields: Field[], initial: Row, submit: (body: Row) => Promise<unknown>) {
  const [values, setValues] = useState<Row>(() => Object.fromEntries(fields.map((f) => [f.name, load(f, initial[f.name])])));
  const [errors, setErrors] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), root = useRef<HTMLFormElement>(null);
  /** Fields can appear after the first render (a sign-in code, a loaded invitation), so a missing value is an empty one. */
  const at = (f: Field) => values[f.name] ?? START[f.type ?? ''] ?? '';
  const visible = fields.filter((f) => !f.show || f.show(values));
  const onSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const body: Row = {}, bad: Record<string, string> = {};
    for (const f of visible) {
      const v = at(f);
      if (f.required && (v === '' || (Array.isArray(v) && !v.length))) { bad[f.name] = f.type === 'checks' ? 'Choose at least one' : f.type === 'select' || f.type === 'student' ? 'Choose one' : 'Fill this in'; continue; }
      try { body[f.name] = save(f, v); } catch (x) { bad[f.name] = (x as Error).message; }
    }
    if (!Object.keys(bad).length) {
      setBusy(true); setErrors({});
      try { await submit(body); return; } catch (x) {
        const issues = x instanceof ApiError ? x.issues : [];
        for (const i of issues) { const f = visible.find((y) => y.name === i.path || y.name === i.path.split('.').pop() || y.name === i.path.split('.')[0]); if (f) bad[f.name] = i.message; }
        if (!Object.keys(bad).length) bad[''] = (x as Error).message;
      } finally { setBusy(false); }
    }
    setErrors(bad);
    setTimeout(() => root.current?.querySelector<HTMLElement>('[aria-invalid=true], .err')?.focus?.());
  };
  return { values, at, set: (k: string, v: unknown) => setValues((p) => ({ ...p, [k]: v })), errors, busy, visible, onSubmit, root };
}
export type FormState = ReturnType<typeof useForm>;

export function Fields({ form }: { form: FormState }) {
  return <>{form.visible.map((f) => <Control key={f.name} f={f} value={form.at(f)} error={form.errors[f.name]} set={(v) => form.set(f.name, v)} />)}{form.errors[''] && <p className="err" role="alert" tabIndex={-1}>{form.errors['']}</p>}</>;
}
function Control({ f, value, error, set }: { f: Field; value: any; error?: string; set: (v: any) => void }) {
  const id = useId(), desc = [f.hint && `${id}h`, error && `${id}e`].filter(Boolean).join(' ') || undefined;
  const common = { id, 'aria-invalid': !!error || undefined, 'aria-describedby': desc, 'aria-required': f.required || undefined, className: 'in' };
  const tail = <>{f.hint && <p className="hint" id={`${id}h`}>{f.hint}</p>}{error && <p className="err" id={`${id}e`} role="alert">{error}</p>}</>;
  if (f.type === 'checkbox') return <div className={`field ${f.half ? 'half' : ''}`}><label className="check"><input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} aria-describedby={desc} /><span>{f.label}</span></label>{tail}</div>;
  if (f.type === 'checks') return <fieldset className="field" aria-describedby={desc}><legend>{f.label}</legend><div className="checks">{f.options!.map(([v, l]) => <label key={v} className="check"><input type="checkbox" checked={value.includes(v)} onChange={(e) => set(e.target.checked ? [...value, v] : value.filter((x: string) => x !== v))} /><span>{l}</span></label>)}{!f.options!.length && <p className="hint">Nothing to choose from yet.</p>}</div>{tail}</fieldset>;
  return <div className={`field ${f.half ? 'half' : ''}`}><label htmlFor={id}>{f.label}{!f.required && !['select', 'color'].includes(f.type ?? '') && <span className="muted" style={{ fontWeight: 400 }}> (optional)</span>}</label>
    {f.type === 'textarea' ? <textarea {...common} rows={f.rows} placeholder={f.placeholder} value={value} onChange={(e) => set(e.target.value)} />
      : f.type === 'select' ? <select {...common} value={value} onChange={(e) => set(e.target.value)}>{(!f.required || value === '') && <option value="">{f.none ?? (f.required ? 'Choose…' : 'None')}</option>}{f.options!.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      : f.type === 'student' ? <StudentPicker common={common} value={value} set={set} />
      : <input {...common} type={{ money: 'text', datetime: 'datetime-local', number: 'number' }[f.type as string] ?? f.type ?? 'text'} inputMode={f.type === 'money' ? 'decimal' : undefined} min={f.min} max={f.max} step={f.step ?? (f.type === 'number' ? 'any' : undefined)} placeholder={f.placeholder} autoComplete={f.auto ?? (f.type === 'password' ? 'current-password' : 'off')} value={value} onChange={(e) => set(e.target.value)} />}
    {tail}</div>;
}
function StudentPicker({ common, value, set }: { common: any; value: string; set: (v: string) => void }) {
  const { base } = useSchool(), [text, setText] = useState(''), [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(text), 250); return () => clearTimeout(t); }, [text]);
  const { data } = useQuery({ queryKey: [`${base}/students?size=30&q=${encodeURIComponent(q)}`], queryFn: () => get(`${base}/students?size=30&q=${encodeURIComponent(q)}`), retry: false });
  const items: Row[] = data?.items ?? [];
  return <div className="stack tight"><input {...common} type="search" placeholder="Type a name or admission number" value={text} onChange={(e) => { setText(e.target.value); set(''); }} />
    <select className="in" size={Math.min(5, Math.max(2, items.length))} aria-label="Matching students" value={value} onChange={(e) => set(e.target.value)}>{items.map((s) => <option key={s.id} value={s.id}>{fullName(s)} · {s.class_name ?? 'No class'} · {s.admission_no}</option>)}</select></div>;
}

export function FormModal({ title, fields, initial = {}, submit, action = 'Save', onClose, intro, wide }: { title: string; fields: Field[]; initial?: Row; submit: (body: Row) => Promise<unknown>; action?: string; onClose: () => void; intro?: ReactNode; wide?: boolean }) {
  const form = useForm(fields, initial, async (b) => { await submit(b); onClose(); }), id = useId();
  return <Modal title={title} onClose={onClose} className={wide ? 'wide' : ''} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="main" type="submit" form={id} disabled={form.busy}>{action}</Button></>}>
    <form id={id} ref={form.root} className="form" noValidate onSubmit={form.onSubmit}>{intro && <div>{intro}</div>}<Fields form={form} /></form></Modal>;
}
