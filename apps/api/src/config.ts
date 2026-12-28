import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const API_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = resolve(API_ROOT, '../..');
if (existsSync(resolve(REPO_ROOT, '.env'))) process.loadEnvFile(resolve(REPO_ROOT, '.env'));
const env = process.env;
const isProd = env.NODE_ENV === 'production';

/** In production every secret must be supplied. In development one is created under .data and reused. */
function secret(name: string): Buffer {
  const given = env[name];
  if (given) {
    const key = Buffer.from(given, 'base64');
    if (key.length !== 32) throw new Error(`${name} must be 32 bytes, base64 encoded (openssl rand -base64 32)`);
    return key;
  }
  if (isProd) throw new Error(`${name} is required in production`);
  const file = resolve(REPO_ROOT, '.data', `${name}.dev`);
  if (!existsSync(file)) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, randomBytes(32).toString('base64'), { mode: 0o600 }); }
  return Buffer.from(readFileSync(file, 'utf8'), 'base64');
}
function url(name: string, dev: string): string {
  if (env[name]) return env[name]!;
  if (isProd) throw new Error(`${name} is required in production`);
  return dev;
}
const PORT = env.PG_DEV_PORT ?? '5439';
const devUrl = (role: string) => `postgres://${role}:${role}@127.0.0.1:${PORT}/${env.PG_DEV_DATABASE ?? 'elimuvex'}`;

export const config = {
  isProd,
  repoRoot: REPO_ROOT,
  port: Number(env.PORT ?? 4000),
  host: env.HOST ?? '0.0.0.0',
  /** Tenant data. Subject to row-level security. */
  databaseUrl: url('DATABASE_URL', devUrl('elimuvex_app')),
  /** Sign-in only. */
  authDatabaseUrl: url('AUTH_DATABASE_URL', devUrl('elimuvex_auth')),
  /** Migrations only; not read by the running server. */
  ownerDatabaseUrl: env.OWNER_DATABASE_URL ?? (isProd ? '' : devUrl('elimuvex_owner')),
  /** Creates roles and the database the first time. Superuser or CREATEROLE + CREATEDB. */
  adminDatabaseUrl: env.ADMIN_DATABASE_URL ?? (isProd ? '' : `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`),
  dataKey: secret('DATA_ENCRYPTION_KEY'),
  /** Previous data key, accepted for reading while a rotation is in progress. */
  previousDataKey: env.DATA_ENCRYPTION_KEY_PREVIOUS ? Buffer.from(env.DATA_ENCRYPTION_KEY_PREVIOUS, 'base64') : null,
  cardKey: secret('CARD_SIGNING_KEY'),
  /** Read only by the backup tool, so the running server never needs to hold it. */
  backupKey: () => secret('BACKUP_KEY'),
  storageDir: resolve(REPO_ROOT, env.STORAGE_DIR ?? '.data/files'),
  webDir: resolve(REPO_ROOT, env.WEB_DIR ?? 'apps/web/dist'),
  publicUrl: env.PUBLIC_URL ?? '',
  /** Browser origins allowed to call the API besides its own: the native app shells. */
  appOrigins: (env.APP_ORIGINS ?? 'capacitor://localhost,https://localhost,tauri://localhost,http://tauri.localhost').split(',').map((s) => s.trim()).filter(Boolean),
  /** 'lax' normally. 'none' only when the app is embedded in another site's frame, such as a hosted preview. */
  cookieSameSite: (() => {
    const mode = env.COOKIE_SAMESITE === 'none' ? 'none' : 'lax';
    if (isProd && mode === 'none' && env.ALLOW_INSECURE_SAMESITE_NONE !== 'true') {
      throw new Error('COOKIE_SAMESITE=none is refused in production because it disables frame protections. Set ALLOW_INSECURE_SAMESITE_NONE=true only if you explicitly accept this risk.');
    }
    return mode as 'none' | 'lax';
  })(),
  trustProxy: env.TRUST_PROXY === 'true',
  allowSchoolSignup: env.ALLOW_SCHOOL_SIGNUP === 'true',
  smtpUrl: env.SMTP_URL ?? '',
  mailFrom: env.MAIL_FROM ?? 'ELIMUVEX <no-reply@localhost>',
  sessionIdleHours: Number(env.SESSION_IDLE_HOURS ?? 12),
  sessionMaxDays: Number(env.SESSION_MAX_DAYS ?? 30),
  maxUploadBytes: Number(env.MAX_UPLOAD_MB ?? 25) * 1024 * 1024,
  rateLimit: env.RATE_LIMIT !== 'off',
};
