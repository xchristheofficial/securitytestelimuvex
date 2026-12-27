import { ArrowLeft, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link as RouterLink, NavLink as RouterNavLink, useNavigate, useSearchParams, type LinkProps } from 'react-router';
import { Offline, type Row } from '../lib/api.ts';
import { useSchool } from '../lib/session.tsx';

export const Mark = ({ size = 34 }: { size?: number }) => (
  <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true"><rect width="32" height="32" rx="7.5" fill="var(--mark-bg, #0C5A4B)" /><path d="M24.5 7.6H8.2l4.9 8.4-4.9 8.4h16.3M13.1 16h9" fill="none" stroke="var(--mark, #fff)" strokeWidth="3.4" /><circle cx="25.2" cy="16" r="2" fill="#FFD84D" /></svg>
);
/** Links inside the current school. */
export const Link = ({ to, ...p }: Omit<LinkProps, 'to'> & { to: string }) => <RouterLink {...p} to={useSchool().url(to)} />;
export const NavLink = ({ to, end, children, onClick }: { to: string; end?: boolean; children: ReactNode; onClick?: () => void }) => <RouterNavLink to={useSchool().url(to)} end={end} onClick={onClick} className={({ isActive }) => (isActive ? 'on' : '')}>{children}</RouterNavLink>;
export const useGo = () => { const nav = useNavigate(), { url } = useSchool(); return (to: string, o?: { replace?: boolean }) => nav(url(to), o); };

type Btn = ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'main' | 'bad' | 'plain'; sm?: boolean; icon?: ReactNode; run?: () => Promise<unknown> | unknown ; /** Ask before running. */ sure?: boolean};
/** `run` disables the button until it settles, so nothing is sent twice. */
export function Button({ kind, sm, icon, run, sure, children, className = '', disabled, onClick, ...p }: Btn) {
  const [busy, setBusy] = useState(false), [ask, setAsk] = useState<'' | 'asking' | 'kept'>(''), live = useRef(true), asked = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const go = run && (async () => { setBusy(true); try { await run(); } finally { if (live.current) { setBusy(false); setAsk(''); } } });
  // `sure` is for removing something in place. The second tap of a double tap lands on these buttons, so they wait half a second.
  if (sure && ask === 'asking') return <span className="row sure" role="group" aria-label={`${p['aria-label'] ?? 'Remove'}: are you sure?`}><button type="button" className={`btn ${sm ? 'sm' : ''}`} autoFocus disabled={busy} onClick={() => { if (Date.now() - asked.current > 500) setAsk('kept'); }}>Keep</button><button type="button" className={`btn bad ${sm ? 'sm' : ''}`} disabled={busy} aria-busy={busy || undefined} onClick={() => { if (Date.now() - asked.current > 500) void go?.(); }}>Yes, remove</button></span>;
  return <button type="button" autoFocus={ask === 'kept'} {...p} className={`btn ${kind ?? ''} ${sm ? 'sm' : ''} ${className}`} disabled={disabled || busy} aria-busy={busy || undefined} onClick={sure ? () => { asked.current = Date.now(); setAsk('asking'); } : go || onClick}>{icon}{children}</button>;
}
export function PageHead({ title, children, note, back }: { title: ReactNode; children?: ReactNode; note?: ReactNode; back?: [string, string] }) {
  useEffect(() => { if (typeof title === 'string') document.title = `${title} · ELIMUVEX`; }, [title]);
  return <div className="head"><div className="grow">{back && <Link className="back" to={back[0]}><ArrowLeft size={15} aria-hidden />{back[1]}</Link>}<h1 tabIndex={-1}>{title}</h1>{note && <p>{note}</p>}</div>{children && <div className="row">{children}</div>}</div>;
}
export const Panel = ({ title, actions, children, className = '', flush }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) => <section className={`panel ${className}`}>{(title || actions) && <header><h2>{title}</h2>{actions && <div className="row">{actions}</div>}</header>}{flush ? children : <div className="body">{children}</div>}</section>;
export const Badge = ({ kind, children }: { kind?: 'good' | 'bad' | 'warn' | 'info'; children: ReactNode }) => <span className={`badge ${kind ?? ''}`}>{children}</span>;
export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => <div className="empty"><b>{title}</b>{children && <p>{children}</p>}{action}</div>;
export const Avatar = ({ name }: { name: string }) => <span className="avatar" aria-hidden="true">{name.split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>;
export const Bar = ({ value, label }: { value: number; label: string }) => <div className="bar" role="img" aria-label={label}><i style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>;
export const Stats = ({ items, money }: { money?: boolean; items: { label: string; value: ReactNode; to?: string; bad?: boolean }[] }) => <div className={`stats ${money ? 'money' : ''}`}>{items.map((s) => { const inner = <><b className={s.bad ? 'bad' : ''}>{s.value}</b><span>{s.label}</span></>; return s.to ? <Link key={s.label} to={s.to}>{inner}</Link> : <div key={s.label}>{inner}</div>; })}</div>;
export const Skeleton = ({ rows = 5 }: { rows?: number }) => <div className="stack tight" style={{ padding: 16 }} role="status"><span className="sr">Loading</span>{Array.from({ length: rows }, (_, i) => <div key={i} className="sk" style={{ width: `${92 - ((i * 17) % 45)}%` }} />)}</div>;
/** Loading, error and data in one place, so no page forgets a state. */
export function Load<T>({ q, children, rows }: { q: { data: T | undefined; error: Error | null; refetch: () => unknown }; children: (d: T) => ReactNode; rows?: number }) {
  if (q.data !== undefined) return <>{children(q.data)}</>;
  if (q.error) return <Empty title={q.error instanceof Offline ? 'Not available offline' : 'This could not be loaded'} action={<Button onClick={() => q.refetch()}>Try again</Button>}>{q.error.message}</Empty>;
  return <Skeleton rows={rows} />;
}

export interface Col<T> { h: string; cell: (r: T) => ReactNode; r?: boolean; head?: boolean }
export function Table<T extends Row>({ rows, cols, to, empty, caption, foot }: { rows: T[]; cols: Col<T>[]; to?: (r: T) => string; empty: ReactNode; caption: string; foot?: ReactNode }) {
  const go = useGo();
  if (!rows.length) return <>{empty}</>;
  return <div className="scroll"><table className="cards"><caption className="sr">{caption}</caption><thead><tr>{cols.map((c, i) => <th key={i} scope="col" className={c.r ? 'r' : ''}>{c.h || <span className="sr">Actions</span>}</th>)}</tr></thead>
    <tbody>{rows.map((r, n) => <tr key={r.id ?? n} className={to ? 'link' : ''} onClick={to ? (e) => { if (!(e.target as HTMLElement).closest('a,button,input,label')) go(to(r)); } : undefined}>{cols.map((c, i) => { const v = i === 0 && to ? <Link to={to(r)}>{c.cell(r)}</Link> : c.cell(r); return i === 0 ? <th key={i} scope="row">{v}</th> : <td key={i} data-l={c.h || undefined} className={c.r ? 'r' : ''}>{v}</td>; })}</tr>)}</tbody>{foot && <tfoot>{foot}</tfoot>}</table></div>;
}
export function Pager({ d, set }: { d: { total: number; page: number; size: number }; set: (p: number) => void }) {
  const last = Math.ceil(d.total / d.size);
  return last > 1 ? <div className="row between" style={{ padding: '10px 16px' }}><span className="muted small">{(d.page - 1) * d.size + 1}–{Math.min(d.total, d.page * d.size)} of {d.total}</span><div className="row"><Button sm disabled={d.page <= 1} onClick={() => set(d.page - 1)}>Previous</Button><Button sm disabled={d.page >= last} onClick={() => set(d.page + 1)}>Next</Button></div></div> : null;
}
/** List filters live in the address bar, so a filtered list can be shared and the back button works. */
export function useFilters(defaults: Record<string, string> = {}) {
  const [sp, setSp] = useSearchParams();
  const f = (k: string) => sp.get(k) ?? defaults[k] ?? '';
  const set = (k: string, v: string) => setSp((p) => { const n = new URLSearchParams(p); v && v !== defaults[k] ? n.set(k, v) : n.delete(k); if (k !== 'page') n.delete('page'); return n; }, { replace: true });
  const query = (...keys: string[]) => { const n = new URLSearchParams(); for (const k of [...keys, 'page']) if (f(k)) n.set(k, f(k)); const s = n.toString(); return s ? `?${s}` : ''; };
  return { f, set, query };
}
export function Search({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [v, setV] = useState(value), id = useId();
  useEffect(() => { const t = setTimeout(() => { if (v !== value) onChange(v); }, 300); return () => clearTimeout(t); });
  return <div className="grow" style={{ maxWidth: 340, minWidth: 180 }}><label className="sr" htmlFor={id}>{label}</label><input id={id} className="in" type="search" placeholder={label} value={v} onChange={(e) => setV(e.target.value)} /></div>;
}
export const Select = ({ label, value, onChange, options, all }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; all?: string }) => <select className="in short" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{all !== undefined && <option value="">{all}</option>}{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
export function Tabs({ tabs, value, onChange }: { tabs: [string, ReactNode][]; value: string; onChange: (v: string) => void }) {
  return <div className="tabs" role="tablist" onKeyDown={(e) => { const i = tabs.findIndex((t) => t[0] === value), d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); onChange(tabs[(i + d + tabs.length) % tabs.length][0]); (e.currentTarget.children[(i + d + tabs.length) % tabs.length] as HTMLElement).focus(); } }}>{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={k === value} tabIndex={k === value ? 0 : -1} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
export function Segmented({ name, value, onChange, options, label }: { name: string; value: string; onChange: (v: any) => void; options: [string, string, string?][]; label: string }) {
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(([v, l, cls]) => <label key={v} className={cls}><input type="radio" name={name} value={v} checked={value === v} onChange={() => onChange(v)} /><span>{l}</span></label>)}</div>;
}

export function Modal({ title, onClose, children, footer, className = '' }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} className={className} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === ref.current && /drawer|pop/.test(className)) onClose(); }}><div className="dlg"><header><h2 id={id}>{title}</h2><button className="iconbtn" onClick={onClose} aria-label="Close"><X size={20} /></button></header><div className="body">{children}</div>{footer && <footer>{footer}</footer>}</div></dialog>;
}
export function Confirm({ title, children, action, bad, onYes, onClose }: { title: string; children: ReactNode; action: string; bad?: boolean; onYes: () => Promise<unknown>; onClose: () => void }) {
  return <Modal title={title} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind={bad ? 'bad' : 'main'} run={async () => { if (await onYes() !== undefined) onClose(); }}>{action}</Button></>}>{children}</Modal>;
}

/** Lesson text: a small, safe subset of Markdown, rendered as elements and never as raw HTML. */
export function Prose({ text }: { text: string }) {
  const inline = (s: string): ReactNode[] => s.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s)]+)/g).map((t, i) => {
    if (/^`.+`$/.test(t)) return <code key={i}>{t.slice(1, -1)}</code>;
    if (/^\*\*.+\*\*$/.test(t)) return <strong key={i}>{t.slice(2, -2)}</strong>;
    if (/^\*[^*]+\*$/.test(t)) return <em key={i}>{t.slice(1, -1)}</em>;
    const l = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(t);
    if (l || /^https?:\/\//.test(t)) return <a key={i} href={l ? l[2] : t} target="_blank" rel="noopener noreferrer">{l ? l[1] : t}</a>;
    return t;
  });
  const out: ReactNode[] = [], lines = text.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length;) {
    const l = lines[i], k = i;
    const take = (re: RegExp) => { const r: string[] = []; while (i < lines.length && re.test(lines[i])) r.push(lines[i++].replace(re, '')); return r; };
    if (!l.trim()) i++;
    else if (l.startsWith('```')) { const b: string[] = []; i++; while (i < lines.length && !lines[i].startsWith('```')) b.push(lines[i++]); i++; out.push(<pre key={k}>{b.join('\n')}</pre>); }
    else if (/^#{1,2} /.test(l)) { out.push(<h2 key={k}>{inline(l.replace(/^#+ /, ''))}</h2>); i++; }
    else if (/^#{3,} /.test(l)) { out.push(<h3 key={k}>{inline(l.replace(/^#+ /, ''))}</h3>); i++; }
    else if (/^[-*] /.test(l)) out.push(<ul key={k}>{take(/^[-*] /).map((x, j) => <li key={j}>{inline(x)}</li>)}</ul>);
    else if (/^\d+[.)] /.test(l)) out.push(<ol key={k}>{take(/^\d+[.)] /).map((x, j) => <li key={j}>{inline(x)}</li>)}</ol>);
    else if (/^> ?/.test(l)) out.push(<blockquote key={k}>{inline(take(/^> ?/).join(' '))}</blockquote>);
    else { const b: string[] = []; do b.push(lines[i++]); while (i < lines.length && lines[i].trim() && !/^(#|[-*] |\d+[.)] |>|```)/.test(lines[i])); out.push(<p key={k}>{b.flatMap((x, j) => (j ? [<br key={`b${j}`} />, ...inline(x)] : inline(x)))}</p>); }
  }
  return <div className="prose">{out}</div>;
}
