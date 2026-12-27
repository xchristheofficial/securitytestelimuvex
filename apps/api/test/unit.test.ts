import { formatMoney, gradeFor, minorDigits, toMinor } from '@elimuvex/shared';
import { describe, expect, it } from 'vitest';
import { cardCode, open, readCardCode, seal, totp, verifyTotp } from '../src/crypto.ts';
import { rank } from '../src/modules/exams.ts';
import { workingDays } from '../src/modules/hr.ts';
import { autoMark } from '../src/modules/quizzes.ts';

describe('crypto', () => {
  it('matches the RFC 6238 test vectors', () => { const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; expect(totp(secret, 1)).toBe('287082'); expect(totp(secret, Math.floor(1111111109 / 30))).toBe('081804'); expect(totp(secret, Math.floor(20000000000 / 30))).toBe('353130'); });
  it('accepts one step of clock drift and refuses reuse', () => { const s = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', now = 1_700_000_000_000, step = Math.floor(now / 30_000); expect(verifyTotp(s, totp(s, step - 1), 0, now)).toBe(step - 1); expect(verifyTotp(s, totp(s, step), step, now)).toBeNull(); expect(verifyTotp(s, totp(s, step - 2), 0, now)).toBeNull(); });
  it('ties ciphertext to its context and detects tampering', () => { const c = seal(Buffer.from('hello'), 'a:1'); expect(open(c, 'a:1').toString()).toBe('hello'); expect(() => open(c, 'a:2')).toThrow(); c[15] ^= 1; expect(() => open(c, 'a:1')).toThrow(); });
  it('signs cards per school', () => { const s = crypto.randomUUID(), id = crypto.randomUUID(); expect(readCardCode(s, cardCode(s, id))).toBe(id); expect(readCardCode(crypto.randomUUID(), cardCode(s, id))).toBeNull(); for (const junk of ['', 'EVX1', 'EVX1.a.b', 'x.y.z']) expect(readCardCode(s, junk)).toBeNull(); });
});
describe('money', () => {
  it('parses without rounding, per currency', () => { expect(toMinor('1,250.50', 'KES')).toBe(125050); expect(toMinor('0.1', 'USD')).toBe(10); expect(toMinor('1.005', 'USD')).toBeNull(); expect(toMinor('500', 'JPY')).toBe(500); expect(toMinor('5.5', 'JPY')).toBeNull(); expect(toMinor('-5', 'USD')).toBeNull(); expect(minorDigits('KWD')).toBe(3); expect(formatMoney(125050, 'USD', 'en-US')).toBe('$1,250.50'); });
});
describe('marking', () => {
  const q = (kind: string, answer: any[], points = 2) => ({ kind, answer, points });
  it('marks each kind of question', () => {
    expect(autoMark(q('single', ['B']), ['B'])).toBe(2); expect(autoMark(q('single', ['B']), ['A'])).toBe(0); expect(autoMark(q('single', ['B']), null)).toBe(0);
    expect(autoMark(q('multiple', ['A', 'C']), ['C', 'A'])).toBe(2); expect(autoMark(q('multiple', ['A', 'C']), ['A'])).toBe(0); expect(autoMark(q('multiple', ['A']), ['A', 'B'])).toBe(0);
    expect(autoMark(q('numeric', [3.14, 0.01]), ['3.15'])).toBe(2); expect(autoMark(q('numeric', [0]), [''])).toBe(0); expect(autoMark(q('numeric', [1000]), ['1,000'])).toBe(2);
    expect(autoMark(q('short', ['Nairobi']), ['  nairobi '])).toBe(2); expect(autoMark(q('essay', []), ['text'])).toBeNull(); expect(autoMark(q('essay', []), [' '])).toBe(0);
  });
  it('ranks with shared places and leaves blanks out', () => {
    const st = ['a', 'b', 'c', 'd'].map((id) => ({ id })), m = (student_id: string, marks: number | null, is_absent = false) => ({ paper_id: 'p', student_id, marks, is_absent });
    expect(rank(st, [{ id: 'p', max_marks: 50 }], [m('a', 40), m('b', 40), m('c', null, true)]).map((r) => [r.mean, r.position])).toEqual([[80, 1], [80, 1], [0, 3], [null, null]]);
  });
  it('grades on the boundary', () => { const b = [{ label: 'E', min_percent: 0, points: 1 }, { label: 'A', min_percent: 80, points: 12 }]; expect(gradeFor(80, b)?.label).toBe('A'); expect(gradeFor(79.9, b)?.label).toBe('E'); });
});
it('counts working days', () => { expect(workingDays('2026-12-21', '2026-12-27')).toBe(5); expect(workingDays('2026-12-26', '2026-12-27')).toBe(0); expect(workingDays('2026-12-25', '2026-12-28')).toBe(2); });
