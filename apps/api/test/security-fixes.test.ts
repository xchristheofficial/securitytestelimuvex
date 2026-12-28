import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { API_ROOT } from '../src/config.ts';

function loadConfigWith(env: Record<string, string>) {
  const script = `import('./src/config.ts').then((m) => console.log(JSON.stringify({ allowSchoolSignup: m.config.allowSchoolSignup, cookieSameSite: m.config.cookieSameSite, trustProxy: m.config.trustProxy })))`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: API_ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
  return JSON.parse(out.trim());
}

describe('security config defaults', () => {
  it('defaults ALLOW_SCHOOL_SIGNUP to false', () => {
    const cfg = loadConfigWith({ NODE_ENV: 'development', ALLOW_SCHOOL_SIGNUP: '' });
    expect(cfg.allowSchoolSignup).toBe(false);
  });

  it('refuses COOKIE_SAMESITE=none in production without explicit override', () => {
    const key = Buffer.alloc(32, 7).toString('base64');
    expect(() =>
      loadConfigWith({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db',
        AUTH_DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db',
        DATA_ENCRYPTION_KEY: key,
        CARD_SIGNING_KEY: key,
        COOKIE_SAMESITE: 'none',
        ALLOW_INSECURE_SAMESITE_NONE: '',
      }),
    ).toThrow();
  });

  it('allows COOKIE_SAMESITE=none in production only with explicit override', () => {
    const key = Buffer.alloc(32, 7).toString('base64');
    const cfg = loadConfigWith({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db',
      AUTH_DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db',
      DATA_ENCRYPTION_KEY: key,
      CARD_SIGNING_KEY: key,
      COOKIE_SAMESITE: 'none',
      ALLOW_INSECURE_SAMESITE_NONE: 'true',
    });
    expect(cfg.cookieSameSite).toBe('none');
  });
});

describe('platform admin provisioning & sync device hardening (static contract)', () => {
  it('uses real role keys and Argon2id createUser() in platform.ts', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(resolve(API_ROOT, 'src/modules/platform.ts'), 'utf8');
    expect(src).not.toContain("gen_salt('bf')");
    expect(src).toContain('createUser({');
    expect(src).toContain('must_change_password: true');
    expect(src).toContain(".default('administrator')");
    expect(src).toContain('platform.schools_update');
    expect(src).toContain('platform.school_admins_list');
    expect(src).toContain('platform.school_admin_provision');
    expect(src).toContain('platform.device_revoke');
  });

  it('blocks revoked devices and foreign user_id overwrites on POST /sync/devices', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(resolve(API_ROOT, 'src/modules/sync.ts'), 'utf8');
    expect(src).toContain('existing?.revoked_at');
    expect(src).toContain('existing.user_id !== ctx.user.id');
    expect(src).toContain("do update set kind = excluded.kind, app_version = excluded.app_version, last_seen = now()");
  });
});
