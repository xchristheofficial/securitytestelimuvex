export * from './permissions.ts';
export * as schemas from './schemas.ts';
export { GENDERS, ATTENDANCE, QUESTION_KINDS, PAYMENT_METHODS, AUDIENCES, CONCERN_CATEGORIES, APPLICATION_STATUSES } from './schemas.ts';

/** Number of decimal digits a currency uses, from the runtime's CLDR data. */
export function minorDigits(currency: string): number {
  try { return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2; } catch { return 2; }
}
/** Parse what a person typed ("1,250.50") into integer minor units without float drift. */
export function toMinor(input: string, currency: string): number | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(input.replace(/[,\s]/g, ''));
  if (!m) return null;
  const digits = minorDigits(currency);
  const fraction = m[2] ?? '';
  if (fraction.length > digits) return null;
  const value = Number(m[1] + fraction.padEnd(digits, '0'));
  return Number.isSafeInteger(value) ? value : null;
}
export function formatMoney(minor: number, currency: string, locale = 'en'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(minor / 10 ** minorDigits(currency));
}
export function gradeFor(percent: number, bands: { label: string; min_percent: number; points: number; descriptor?: string | null }[]) {
  return [...bands].sort((a, b) => b.min_percent - a.min_percent).find((b) => percent >= b.min_percent) ?? null;
}
