import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import type { Permission } from '@elimuvex/shared';
import { ApiError, get, setApiUser, write, writeOrQueue, type Row } from './api.ts';
import { onColor, readable, setLocale } from './format.ts';
import { loadToken, saveToken } from './native.ts';
import { claimFor, clearCache, wipe } from './offline.ts';
import { toast } from '../ui/feedback.tsx';

export interface User { id: string; email: string | null; username: string | null; full_name: string; mfa_enabled: boolean; must_change_password: boolean }
export interface MySchool { id: string; slug: string; name: string; motto: string | null; brand_color: string; logo_file_id: string | null; roles: string[] }
interface Session { user: User | null; schools: MySchool[]; ready: boolean; accept: (r: any) => Promise<void>; reload: () => Promise<void>; signOut: () => Promise<void> }
const Ctx = createContext<Session>(null!);
export const useSession = () => useContext(Ctx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<{ user: User; schools: MySchool[] } | null>(null);
  const [ready, setReady] = useState(false);
  const qc = useQueryClient();
  // The server says this session is over. Saved pages go; unsent work stays, encrypted, for the same person to send after signing in.
  const ended = useCallback(() => { setMe(null); setApiUser('', () => {}); qc.clear(); void clearCache().catch(() => {}); void saveToken(null); toast('Your session has ended. Sign in again to continue.'); }, [qc]);
  const apply = useCallback(async (m: { user: User; schools: MySchool[] }) => { await claimFor(m.user.id).catch(() => {}); setApiUser(m.user.id, ended); setMe({ user: m.user, schools: m.schools }); }, [ended]);
  const reload = useCallback(async () => { await apply(await get('/api/v1/auth/me', localStorage.getItem('evx-user') ?? '')); }, [apply]);
  useEffect(() => { void (async () => { await loadToken(); try { await reload(); } catch { /* not signed in, or offline with nothing saved */ } setReady(true); })(); }, [reload]);
  const accept = useCallback(async (r: any) => { if (r.token) await saveToken(r.token); qc.clear(); await apply(r); void get('/api/v1/auth/me').catch(() => {}); }, [apply, qc]);
  const signOut = useCallback(async () => {
    await write('POST', '/api/v1/auth/logout').catch(() => {});
    setApiUser('', () => {}); await saveToken(null); await wipe().catch(() => {}); localStorage.removeItem('evx-user'); qc.clear(); setMe(null);
  }, [qc]);
  return <Ctx.Provider value={{ user: me?.user ?? null, schools: me?.schools ?? [], ready, accept, reload, signOut }}>{children}</Ctx.Provider>;
}

// ---- the school being viewed. It comes from the address bar, so two tabs can show two schools safely.
export interface SchoolCtx { school: Row; base: string; can: (...p: Permission[]) => boolean; me: { user_id: string; staff: Row | null; student: Row | null; children: Row[] }; isStaff: boolean; today: string; url: (path: string) => string }
const School = createContext<SchoolCtx>(null!);
export const useSchool = () => useContext(School);
export function SchoolProvider({ slug, children, fallback }: { slug: string; children: ReactNode; fallback: (e: Error | null) => ReactNode }) {
  const { schools } = useSession();
  const mine = schools.find((s) => s.slug === slug);
  const url = `/api/v1/schools/${mine?.id}`;
  const { data, error } = useQuery({ queryKey: [url], queryFn: () => get(url), enabled: !!mine, staleTime: 60_000, retry: (n, e) => !(e instanceof ApiError) && n < 1 });
  const dark = useDark();
  useLayoutEffect(() => {
    const brand = data?.school.brand_color ?? '#0C5A4B', root = document.documentElement.style;
    root.setProperty('--brand', brand); root.setProperty('--on-brand', onColor(brand)); root.setProperty('--brand-ink', readable(brand, dark ? '#1a2421' : '#ffffff'));
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', brand);
    return () => { for (const p of ['--brand', '--on-brand', '--brand-ink']) root.removeProperty(p); };
  }, [data, dark]);
  const value = useMemo<SchoolCtx | null>(() => {
    if (!data) return null;
    setLocale({ locale: data.school.locale, timezone: data.school.timezone, currency: data.school.currency });
    const isStaff = !data.role_keys.length || data.role_keys.some((k: string) => k !== 'student' && k !== 'parent');
    return { school: data.school, base: url, can: (...p) => p.some((x) => data.permissions.includes(x)), me: data.me, isStaff, today: data.today, url: (path) => `/s/${slug}${path === '/' ? '' : path}` };
  }, [data, slug, url]);
  if (!mine) return fallback(new ApiError(404, 'not_found', 'You do not have access to this school.'));
  if (!value) return fallback(error);
  return <School.Provider value={value}>{children}</School.Provider>;
}

// ---- data hooks
/** `keep` leaves the last page of a list up while the next loads. Never use it where the path names a person or a class. */
export function useGet<T = any>(path: string | null, o: { every?: number; keep?: boolean } = {}) {
  const { base } = useSchool();
  return useQuery<T>({ queryKey: [base + path], queryFn: () => get(base + path), enabled: path !== null, refetchInterval: o.every, retry: false, placeholderData: o.keep ? (prev: any) => prev : undefined });
}
/** Write, refresh what is on screen, and say what happened. Returns undefined when it failed; form errors are thrown to the form. */
export function useAct() {
  const { base } = useSchool(), qc = useQueryClient();
  const refresh = () => qc.invalidateQueries();
  return {
    refresh,
    send: async (method: string, path: string, body?: unknown, done?: string) => { const r = await write(method, base + path, body); void refresh(); if (done) toast(done); return r; },
    /** For buttons outside a form: failures become a message. */
    tap: async (method: string, path: string, body?: unknown, done?: string) => { try { const r = await write(method, base + path, body); void refresh(); if (done) toast(done); return r ?? true; } catch (e) { toast((e as Error).message, 'bad'); return undefined; } },
    /** For work that must not be lost without a connection. */
    keep: async (method: string, path: string, body: unknown, label: string, done: string) => {
      try { const r = await writeOrQueue(method, base + path, body, label); if (r.queued) toast(`${label} saved on this device. It will be sent when you are back online.`); else { void refresh(); toast(done); } return r; } catch (e) { toast((e as Error).message, 'bad'); return undefined; }
    },
  };
}
export function useDark() {
  const [dark, set] = useState(() => isDark());
  useEffect(() => { const m = matchMedia('(prefers-color-scheme: dark)'), f = () => set(isDark()); m.addEventListener('change', f); window.addEventListener('evx-theme', f); return () => { m.removeEventListener('change', f); window.removeEventListener('evx-theme', f); }; }, []);
  return dark;
}
export const themeChoice = () => localStorage.getItem('evx-theme') ?? 'system';
const isDark = () => { const t = themeChoice(); return t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches); };
export function setTheme(t: string) { localStorage.setItem('evx-theme', t); document.documentElement.dataset.theme = isDark() ? 'dark' : 'light'; window.dispatchEvent(new Event('evx-theme')); }
export function initTheme() { setTheme(themeChoice()); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => setTheme(themeChoice())); }
