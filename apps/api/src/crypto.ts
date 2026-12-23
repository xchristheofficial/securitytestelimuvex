import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { config } from './config.ts';

export const sha256 = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
export const newToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

// ---- passwords: Argon2id, OWASP minimums ------------------------------------
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
export const hashPassword = (p: string) => argonHash(p, ARGON);
export const verifyPassword = (h: string, p: string) => argonVerify(h, p).catch(() => false);
/** Verified against when an account does not exist, so timing does not reveal which accounts do. */
export const DECOY_HASH = await hashPassword(newToken());

// ---- field and file encryption: AES-256-GCM ----------------------------------
// `context` binds ciphertext to its place (for example "health:<school>:<student>"),
// so a value copied to another row or another school fails to decrypt.
export function seal(plain: Buffer, context: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', config.dataKey, iv);
  c.setAAD(Buffer.from(context));
  return Buffer.concat([Buffer.from([1]), iv, c.update(plain), c.final(), c.getAuthTag()]);
}
export function open(sealed: Buffer, context: string): Buffer {
  if (sealed[0] !== 1) throw new Error('Unknown ciphertext version');
  const keys = [config.dataKey, config.previousDataKey].filter((k): k is Buffer => !!k);
  let failure: unknown;
  for (const key of keys) {
    try {
      const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(1, 13));
      d.setAAD(Buffer.from(context));
      d.setAuthTag(sealed.subarray(-16));
      return Buffer.concat([d.update(sealed.subarray(13, -16)), d.final()]);
    } catch (e) { failure = e; }
  }
  throw failure;
}
export const sealText = (v: string, context: string) => seal(Buffer.from(v, 'utf8'), context).toString('base64');
export const openText = (v: string, context: string) => open(Buffer.from(v, 'base64'), context).toString('utf8');

// ---- ID card codes: a signed random id, nothing personal ----------------------
const cardMac = (schoolId: string, cardId: string) => createHmac('sha256', config.cardKey).update(`card:${schoolId}:${cardId}`).digest().subarray(0, 12);
export function cardCode(schoolId: string, cardId: string): string {
  return `EVX1.${Buffer.from(cardId.replaceAll('-', ''), 'hex').toString('base64url')}.${cardMac(schoolId, cardId).toString('base64url')}`;
}
/** Returns the card id when the code was issued by this server for this school. */
export function readCardCode(schoolId: string, code: string): string | null {
  const [v, body, mac] = code.trim().split('.');
  if (v !== 'EVX1' || !body || !mac) return null;
  const hex = Buffer.from(body, 'base64url').toString('hex');
  if (hex.length !== 32) return null;
  const cardId = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  const given = Buffer.from(mac, 'base64url'), expected = cardMac(schoolId, cardId);
  return given.length === expected.length && timingSafeEqual(given, expected) ? cardId : null;
}

// ---- TOTP (RFC 6238, SHA-1, 6 digits, 30 s) -----------------------------------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret(): string { return Array.from(randomBytes(32), (b) => B32[b & 31]).join(''); }
function fromBase32(s: string): Buffer {
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of s) { value = (value << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export function totp(secret: string, step: number): string {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** Returns the matched time step, or null. Steps at or before `lastStep` are refused so a code works once. */
export function verifyTotp(secret: string, code: string, lastStep: number, now = Date.now()): number | null {
  const step = Math.floor(now / 30_000);
  for (const s of [step, step - 1, step + 1]) if (s > lastStep && timingSafeEqual(Buffer.from(totp(secret, s)), Buffer.from(code.padEnd(6).slice(0, 6)))) return s;
  return null;
}
