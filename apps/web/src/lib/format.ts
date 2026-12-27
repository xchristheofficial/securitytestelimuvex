import { formatMoney, minorDigits, toMinor } from '@elimuvex/shared';

/** Formatting follows the school, not the device: a parent abroad sees the school's time and currency. */
export interface Locale { locale: string; timezone: string; currency: string }
let L: Locale = { locale: 'en', timezone: 'UTC', currency: 'USD' };
export const setLocale = (l: Locale) => { L = l; };
const safe = (o: Intl.DateTimeFormatOptions) => { try { return new Intl.DateTimeFormat(L.locale, o); } catch { return new Intl.DateTimeFormat('en', o); } };

/** A calendar date ("2026-03-01") has no time zone, so it is formatted as UTC to avoid slipping a day. */
export const date = (d?: string | null, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }) => (d ? safe({ ...o, timeZone: 'UTC' }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : '–');
/** "3 Jan to 9 Apr 2027". The first year is shown only when it differs, never just dropped. */
export const span = (a: string, b: string) => `${a.slice(0, 4) === b.slice(0, 4) ? date(a, { day: 'numeric', month: 'short' }) : date(a)} to ${date(b)}`;
export const time = (iso?: string | null) => (iso ? safe({ timeStyle: 'short', timeZone: L.timezone }).format(new Date(iso)) : '–');
export const dateTime = (iso?: string | null) => (iso ? safe({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: L.timezone }).format(new Date(iso)) : '–');
export const dayOf = (iso: string) => localParts(iso).slice(0, 10);
export const clock = (t?: string | null) => (t ? safe({ timeStyle: 'short', timeZone: 'UTC' }).format(new Date(`2000-01-01T${t}:00Z`)) : '–');
export const money = (minor: number) => { try { return formatMoney(minor, L.currency, L.locale); } catch { return formatMoney(minor, L.currency, 'en'); } };
/** For headline figures: no ".00" on whole amounts. */
export const moneyBig = (minor: number) => { const o = { trailingZeroDisplay: 'stripIfInteger' } as Intl.NumberFormatOptions; try { return formatMoney(minor, L.currency, L.locale, o); } catch { return formatMoney(minor, L.currency, 'en', o); } };
export const parseMoney = (s: string) => toMinor(s, L.currency);
export const moneyInput = (minor: number) => (minor / 10 ** minorDigits(L.currency)).toFixed(minorDigits(L.currency));
export const currency = () => L.currency;
export const percent = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–');
export const name = (x: { first_name?: string; last_name?: string } | null | undefined) => (x ? `${x.first_name ?? ''} ${x.last_name ?? ''}`.trim() : '');
export const size = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${Math.round(n / 1024)} KB` : `${(n / 1_048_576).toFixed(1)} MB`);
export const label = (s: string) => { const t = s.replaceAll('_', ' '); return t[0].toUpperCase() + t.slice(1); };
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export function ago(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return s < 604_800 ? `${Math.floor(s / 86_400)} d ago` : date(localParts(iso));
}

/** Wall-clock time in the school's zone, as a datetime-local value. */
export function localParts(iso: string, zone = L.timezone): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
/** The reverse: a datetime-local value typed in school time, as an exact instant. */
export function fromLocal(local: string, zone = L.timezone): string {
  const want = Date.parse(`${local}:00Z`);
  let t = want;
  for (let i = 0; i < 2; i++) t += want - Date.parse(`${localParts(new Date(t).toISOString(), zone)}:00Z`);  // second pass settles daylight-saving edges
  return new Date(t).toISOString();
}

// ---- school colour: keep text readable whatever colour a school picks ------------
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const hex2 = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
/** The background plus a 9% wash of the colour, as `--tint` in the stylesheet. */
export const tint = (hex: string, background: string) => { const b = rgb(background); return hex2(rgb(hex).map((v, i) => v * 0.09 + b[i] * 0.91)); };
/** Move a colour toward black or white until it reaches 4.5:1 on the given background and on its own tint. */
export function readable(hex: string, background: string): string {
  const to = lum(rgb(background)) > 0.4 ? 0 : 255;
  for (let k = 0; k <= 1; k += 0.05) { const c = hex2(rgb(hex).map((v) => v + (to - v) * k)); if (Math.min(contrast(c, background), contrast(c, tint(c, background))) >= 4.6) return c; }
  return to ? '#ffffff' : '#000000';
}
/** Black or white always reaches 4.5:1 on any colour; the softer ink is used where it is enough. */
export const onColor = (hex: string) => ['#ffffff', '#13201c'].find((c) => contrast(hex, c) >= 4.5) ?? '#000000';
