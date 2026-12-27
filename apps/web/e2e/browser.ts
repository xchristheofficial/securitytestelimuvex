import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';

export const BASE = process.env.E2E_URL ?? 'http://localhost:4000', PASSWORD = 'correct horse battery staple';
export async function launch(extra: string[] = []): Promise<Browser> {
  const installed = process.env.CHROME_PATH ?? ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => existsSync(p));
  const fake = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...extra];
  if (!installed) {
    // The packaged build is for Linux servers with no browser. This variable makes it unpack the system libraries it needs too.
    process.env.AWS_LAMBDA_JS_RUNTIME ??= 'nodejs22.x';
    const { default: s, inflate } = await import('@sparticuz/chromium');
    if (!existsSync(join(tmpdir(), 'al2023'))) await inflate(join(dirname(createRequire(import.meta.url).resolve('@sparticuz/chromium')), '../bin/al2023.tar.br'));
    return chromium.launch({ executablePath: await s.executablePath(), headless: true, args: ['--no-sandbox', '--disable-gpu', '--font-render-hinting=none', ...fake] });
  }
  return chromium.launch({ executablePath: installed, args: fake });
}
export async function signIn(page: Page, who: string, password = PASSWORD) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel(/email or username/i).fill(who);
  await page.getByLabel(/^password/i).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/s\/|\/schools/);
}
