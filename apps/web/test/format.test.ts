import { describe, expect, it } from 'vitest';
import { contrast, date, fromLocal, localParts, money, moneyBig, onColor, readable, setLocale, span, tint } from '../src/lib/format.ts';

describe('school time', () => {
  it('shows a calendar date as written, whatever the time zone', () => {
    for (const timezone of ['Pacific/Kiritimati', 'America/Los_Angeles', 'UTC']) { setLocale({ locale: 'en-GB', timezone, currency: 'KES' }); expect(date('2026-03-01')).toBe('1 Mar 2026'); }
  });
  it('turns school wall-clock time into the right instant and back', () => {
    expect(fromLocal('2026-03-01T08:00', 'Africa/Nairobi')).toBe('2026-03-01T05:00:00.000Z');
    expect(fromLocal('2026-07-01T08:00', 'Europe/London')).toBe('2026-07-01T07:00:00.000Z');
    expect(fromLocal('2026-01-01T08:00', 'Asia/Kathmandu')).toBe('2026-01-01T02:15:00.000Z');
    for (const zone of ['Africa/Nairobi', 'Europe/London', 'America/New_York', 'Australia/Lord_Howe', 'Asia/Kolkata']) for (let d = 1; d <= 365; d += 3) {
      const local = new Date(Date.UTC(2026, 0, d, 9, 30)).toISOString().slice(0, 16);
      expect(localParts(fromLocal(local, zone), zone), `${zone} ${local}`).toBe(local);
    }
  });
  it('never drops a year from a range that crosses one', () => {
    setLocale({ locale: 'en-GB', timezone: 'UTC', currency: 'KES' });
    expect(span('2027-01-12', '2027-01-13')).toBe('12 Jan to 13 Jan 2027'); expect(span('2026-05-22', '2027-05-21')).toBe('22 May 2026 to 21 May 2027');
  });
});
describe('money', () => {
  it('uses the decimals of the currency', () => {
    setLocale({ locale: 'en-KE', timezone: 'UTC', currency: 'KES' }); expect(money(3530050)).toMatch(/35,300\.50/); expect(moneyBig(3530000)).toMatch(/35,300$/); expect(moneyBig(3530050)).toMatch(/35,300\.50$/);
    setLocale({ locale: 'fr-CI', timezone: 'UTC', currency: 'XOF' }); expect(money(150000).replace(/\s/g, ' ')).toMatch(/^150 000 /);
  });
});
describe('school colours', () => {
  it('stay readable, for any colour, in both themes', () => {
    const levels = ['00', '33', '66', '99', 'cc', 'ff'];
    for (const r of levels) for (const g of levels) for (const b of levels) {
      const c = `#${r}${g}${b}`; expect(contrast(c, onColor(c)), `${c} button`).toBeGreaterThanOrEqual(4.5);
      for (const surface of ['#ffffff', '#1a2421']) { const ink = readable(c, surface); expect(contrast(ink, surface), `${c} on ${surface}`).toBeGreaterThanOrEqual(4.5); expect(contrast(ink, tint(ink, surface)), `${c} on its tint over ${surface}`).toBeGreaterThanOrEqual(4.5); }
    }
  });
});
