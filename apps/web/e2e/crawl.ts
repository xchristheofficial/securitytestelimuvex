// Opens every page each kind of person can reach, at desktop and phone width, and fails on: script errors, failed requests,
// broken pages, unformatted values, sideways scrolling, and accessibility violations (WCAG 2 A and AA, by axe-core).
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from 'playwright-core';
import { BASE, launch, signIn } from './browser.ts';

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const ROLES: Record<string, string> = { owner: 'grace@baobab.example', teacher: 'daniel@baobab.example', bursar: 'joyce@baobab.example', librarian: 'ali@baobab.example', reception: 'esther@baobab.example', safeguarding: 'lucy@baobab.example', parent: 'fatuma@family.example', student: 'adm-0001@baobab-ridge' };
const SHOTS = process.env.SHOTS, only = process.env.ROLES?.split(','), dark = process.env.THEME === 'dark';
const UUID = /[0-9a-f]{8}-[0-9a-f-]{27}/g;
export interface Problem { who: string; page: string; what: string }

export async function crawl(): Promise<{ pages: number; problems: Problem[] }> {
  const browser = await launch(), problems: Problem[] = []; let pages = 0;
  for (const [who, login] of Object.entries(ROLES)) {
    if (only && !only.includes(who)) continue;
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, serviceWorkers: 'block', bypassCSP: true, colorScheme: dark ? 'dark' : 'light' }), page = await ctx.newPage();
    let at = ''; const bad = (what: string) => problems.push({ who, page: at, what });
    await signIn(page, login); await page.waitForLoadState('networkidle');
    page.on('pageerror', (e) => bad(`script error: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') bad(`console: ${m.text().slice(0, 200)}`); });
    page.on('response', (r) => { if (r.status() >= 400) bad(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname.replace(UUID, ':id')}`); });
    const home = '/s/baobab-ridge', queue = [home], seen = new Set([home]), key = (h: string) => h.replace(UUID, ':id').replace(/on_date=[\d-]+/, 'on_date=');
    if (SHOTS) mkdirSync(`${SHOTS}/${who}`, { recursive: true });
    const discover = async () => { for (const h of await page.$$eval('a[href^="/s/"]', (l) => l.map((a) => a.getAttribute('href')!))) if (!seen.has(key(h))) { seen.add(key(h)); queue.push(h); } };
    while (queue.length) {
      const href = queue.shift()!; at = key(href).slice(home.length) || '/'; pages++;
      await page.goto(BASE + href); await page.waitForLoadState('networkidle');
      await check(page, bad, `${who}/${at.replace(/[^\w]+/g, '_')}`);
      await discover();
      const tabs = await page.getByRole('tab').count();
      for (let i = 1; i < tabs; i++) { const t = page.getByRole('tab').nth(i); at = `${key(href).slice(home.length)} [${await t.innerText()}]`; await t.click(); await page.waitForLoadState('networkidle'); await page.waitForTimeout(60); pages++; await check(page, bad, `${who}/${at.replace(/[^\w]+/g, '_')}`); await discover(); }
    }
    await ctx.close();
  }
  await browser.close();
  return { pages, problems };
}
async function check(page: Page, bad: (s: string) => void, shot: string) {
  await page.locator('main .sk').first().waitFor({ state: 'detached', timeout: 5000 }).catch(() => bad('still loading after 5 seconds'));
  const text = await page.locator('main').innerText();
  for (const t of ['This page stopped working', 'This could not be loaded', 'There is no page here', 'You do not have access', 'undefined', 'NaN', 'Invalid Date', '[object Object]', 'null']) if (new RegExp(`(^|[^\\w])${t.replace(/[[\]]/g, '\\$&')}($|[^\\w])`).test(text)) bad(`shows “${t}”`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${shot}.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(40);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (over > 1) bad(`scrolls sideways by ${over}px on a phone: ${await page.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.scroll,.day,.tabs')).slice(0, 3).map((e) => `${e.tagName}.${e.className}`).join(' '))}`);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${shot}-m.png` });
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.evaluate(axe);
  const r = await page.evaluate(() => (window as any).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }));
  for (const v of r.violations) bad(`a11y ${v.id} (${v.nodes.length}): ${v.nodes[0].html.slice(0, 140)} ${v.nodes[0].failureSummary?.split('\n')[1]?.trim().slice(0, 170) ?? ''}`);
}
if (process.argv[1]?.endsWith('crawl.ts')) {
  const { pages, problems } = await crawl(), groups = new Map<string, Problem[]>();
  for (const p of problems) groups.set(p.what, [...(groups.get(p.what) ?? []), p]);
  for (const [what, l] of groups) console.log(`\n${what}\n   ${[...new Set(l.map((p) => `${p.who} ${p.page}`))].slice(0, 6).join(' | ')}${l.length > 6 ? ` … ${l.length} times` : ''}`);
  console.log(`\n${pages} page views, ${problems.length} problems`);
  process.exit(problems.length ? 1 : 0);
}
