import { useSyncExternalStore } from 'react';
import { toast } from '../ui/feedback.tsx';
import { isNative } from './native.ts';

let prompt: any = null;
const subs = new Set<() => void>(), tell = () => subs.forEach((s) => s());
/** Start the service worker, and offer (never force) an update so nobody loses what they are typing. */
export function startPwa() {
  if (isNative) return;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; tell(); });
  window.addEventListener('appinstalled', () => { prompt = null; tell(); });
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  let accepted = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (accepted) location.reload(); });
  void navigator.serviceWorker.register('/sw.js').then((reg) => {
    const offer = (w: ServiceWorker | null) => { if (w && navigator.serviceWorker.controller) toast('A new version of ELIMUVEX is ready.', 'ok', { label: 'Update now', run: () => { accepted = true; w.postMessage('update'); } }); };
    offer(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); }); });
    setInterval(() => { void reg.update().catch(() => {}); }, 3_600_000);
  }).catch(() => {});
}
export const installed = () => isNative || matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
export const useInstall = () => useSyncExternalStore((s) => { subs.add(s); return () => subs.delete(s); }, () => prompt) ? async () => { await prompt.prompt(); prompt = null; tell(); } : null;
