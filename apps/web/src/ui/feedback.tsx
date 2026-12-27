import { useSyncExternalStore } from 'react';

interface Toast { id: number; text: string; kind: 'ok' | 'bad'; action?: { label: string; run: () => void } }
let toasts: Toast[] = [], n = 0;
const subs = new Set<() => void>(), push = () => subs.forEach((s) => s());
export function toast(text: string, kind: Toast['kind'] = 'ok', action?: Toast['action']) {
  const t = { id: ++n, text, kind, action };
  toasts = [...toasts.filter((x) => x.text !== text).slice(-2), t]; push();
  if (!action) setTimeout(() => dismiss(t.id), kind === 'bad' ? 9000 : 5000);
}
const dismiss = (id: number) => { toasts = toasts.filter((t) => t.id !== id); push(); };
export function Toasts() {
  const list = useSyncExternalStore((s) => { subs.add(s); return () => subs.delete(s); }, () => toasts);
  return <div className="toasts" role="status" aria-live="polite">{list.map((t) => <div key={t.id} className={`toast ${t.kind}`}><span>{t.text}</span><button onClick={() => { t.action?.run(); dismiss(t.id); }}>{t.action?.label ?? 'Close'}</button></div>)}</div>;
}
