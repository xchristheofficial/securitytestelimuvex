import { describe, it, expect } from 'vitest';

describe('Owner Control Centre web app', () => {
  it('has a valid package.json', async () => {
    const pkg = JSON.parse(await import('node:fs').then(f => f.readFileSync(new URL('../package.json', import.meta.url), 'utf8')));
    expect(pkg.name).toBe('@elimuvex/owner-web');
    expect(pkg.scripts.dev).toBeDefined();
    expect(pkg.scripts.build).toBeDefined();
    expect(pkg.scripts.typecheck).toBeDefined();
  });

  it('has a manifest for PWA', async () => {
    const fs = await import('node:fs');
    const manifest = JSON.parse(fs.readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));
    expect(manifest.name).toContain('ELIMUVEX');
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.length).toBeGreaterThan(0);
  });

  it('API client types cover all platform endpoints', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../src/lib/api.ts', import.meta.url), 'utf8');
    // Verify key endpoints are present
    expect(src).toContain('/api/v1/platform/overview');
    expect(src).toContain('/api/v1/platform/schools');
    expect(src).toContain('/api/v1/platform/users');
    expect(src).toContain('/api/v1/platform/devices');
    expect(src).toContain('/api/v1/platform/owners');
    expect(src).toContain('/api/v1/platform/monitor/server');
    expect(src).toContain('/api/v1/platform/monitor/sync');
    expect(src).toContain('/api/v1/platform/backups');
    expect(src).toContain('/api/v1/platform/audit');
    expect(src).toContain('/api/v1/platform/ai');
    expect(src).toContain('/api/v1/platform/settings');
  });

  it('token stored in sessionStorage (not localStorage)', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../src/lib/api.ts', import.meta.url), 'utf8');
    expect(src).toContain('sessionStorage');
    expect(src).not.toContain('localStorage.');
    expect(src).not.toContain('localStorage[');
  });
});
