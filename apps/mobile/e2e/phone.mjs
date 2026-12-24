// Drives the installed test app on a real phone or emulator: the actual app, not a browser standing in for it.
// Needs the demo schools (npm run db:demo), the server (npm start), one phone in `adb devices` and the test app installed.
//   npm run test:phone -w @elimuvex/mobile
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import { _android } from 'playwright-core';
import sharp from 'sharp';

const APP = 'com.elimuvex.app.debug', SERVER = 'http://127.0.0.1:4000', PASSWORD = 'correct horse battery staple', SHOTS = process.env.SHOTS;
const adb = (...a) => execFileSync(process.env.ADB ?? 'adb', a, { encoding: 'utf8', maxBuffer: 1 << 26 });
const sh = (c) => adb('shell', c), wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), must = (ok, why) => { if (!ok) throw new Error(why); };
const until = async (what, test, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(400)) { const r = await test(); if (r) return r; } throw new Error(`Waited ${ms / 1000} s for ${what}. On screen: ${words().slice(0, 25).join(' | ')}. In front: ${front()}`); };
/** What Android itself has on screen, including its own dialogs, which a web page cannot see. */
const screen = () => { try { return adb('exec-out', 'uiautomator dump /dev/tty'); } catch { return ''; } };
const nodes = () => [...screen().matchAll(/<node [^>]*>/g)].map(([n]) => ({ text: /\btext="([^"]*)"/.exec(n)[1] || /content-desc="([^"]*)"/.exec(n)?.[1] || '', box: /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(n)?.slice(1).map(Number) }));
const words = () => nodes().map((n) => n.text).filter(Boolean);
const front = () => /(?:topResumedActivity|mResumedActivity)[^\n]*? ([\w.]+\/[\w.$]+)/.exec(sh('dumpsys activity activities'))?.[1] ?? '';
const press = async (re) => { const n = await until(`a button like ${re}`, () => nodes().find((x) => re.test(x.text) && x.box)); const [a, b, c, d] = n.box; sh(`input tap ${(a + c) >> 1} ${(b + d) >> 1}`); };
const shot = (name) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); writeFileSync(join(SHOTS, `${name}.png`), execFileSync(process.env.ADB ?? 'adb', ['exec-out', 'screencap -p'], { maxBuffer: 1 << 26 })); };
// The phone reaches the server through this relay. Removing adb's own link would leave open connections working, which is not what losing the network is like.
let online = true; const joined = new Set(), asked = new Map();
const relay = createServer((a) => { if (!online) return a.destroy(); const b = connect(4000, '127.0.0.1'); a.on('data', (d) => { const q = /^[A-Z]+ \/\S* HTTP/.exec(d.toString('latin1', 0, 300)); if (q) asked.set(a, q[0]); }).on('close', () => asked.delete(a)); b.on('data', () => asked.delete(a)); for (const [x, y] of [[a, b], [b, a]]) { joined.add(x); x.on('error', () => {}).on('close', () => { joined.delete(x); y.destroy(); }).pipe(y); } });
await new Promise((ok) => relay.listen(0, '127.0.0.1', ok)); const cable = (on) => { online = on; if (!on) for (const x of joined) x.destroy(); };

const [device] = await _android.devices({ omitDriverInstall: true }); must(device, 'No phone is connected.'); device.setDefaultTimeout(20_000);
let page, token = ''; const waiting = new Set();
async function open() {
  cable(true); await start();
}
async function restart() { sh(`am force-stop ${APP}`); await wait(1500); await open(); }
async function start() {
  sh(`am start -W -n ${APP}/com.elimuvex.app.MainActivity`);
  // By process number, because the screen of the copy that was just closed can still be listed for a moment.
  const pid = Number(sh(`pidof ${APP}`)), view = await until('the app’s screen', () => device.webViews().find((v) => v.pid() === pid), 60_000); page = await view.page(); page.setDefaultTimeout(40_000);
  waiting.clear(); page.on('requestfinished', (r) => waiting.delete(r)); page.on('requestfailed', (r) => waiting.delete(r));
  page.on('request', (r) => { waiting.add(r); token = /^Bearer (.+)$/.exec(r.headers().authorization ?? '')?.[1] ?? token; });
}
const click = (name, role = 'button') => page.getByRole(role, { name }).first().click(), sees = (t) => page.getByText(t).first().waitFor();
async function signIn(who) { await page.getByLabel(/email or username/i).fill(who); await page.getByLabel(/^password/i).fill(PASSWORD); await click('Sign in'); await page.waitForURL(/\/s\/|\/schools/); }
/** Opens a page and waits for some text in it. Asks from outside, because a slow virtual phone can go a long time without drawing, and waiting inside the page needs drawing. */
async function visit(path, text) {
  const t = Date.now(); await page.goto(`https://localhost${path}`);
  await until(`"${text}" on ${path}`, () => page.evaluate((x) => document.body.innerText.includes(x), text).catch(() => false), 60_000); const inPage = Date.now() - t;
  const drawn = await Promise.race([page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => ok(1)))), wait(60_000)]); console.log(`        ${path}: content after ${inPage} ms, ${drawn ? `drawn after ${Date.now() - t} ms` : 'not drawn in 60 s'}, load ${sh('cat /proc/loadavg').split(' ')[0]}`);
}
/** The same account seen from outside the app, as the web app would. */
async function web(who) {
  const head = { 'content-type': 'application/json', 'x-evx': '1', 'x-evx-client': 'native' }, r = await fetch(`${SERVER}/api/v1/auth/login`, { method: 'POST', headers: head, body: JSON.stringify({ identifier: who, login: who, email: who, password: PASSWORD }) }), { token: t, schools } = await r.json();
  return { schools, get: async (school, path) => (await fetch(`${SERVER}/api/v1/schools/${school}${path}`, { headers: { authorization: `Bearer ${t}`, 'x-evx-client': 'native' } })).json() };
}

let passed = 0; const failed = [];
async function step(name, run) { const t = Date.now(); try { await run(); passed++; console.log(`  ok    ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`); } catch (e) { failed.push(name); const alive = await Promise.race([page?.evaluate(() => document.visibilityState).catch((x) => x.message), wait(3000).then(() => 'not answering')]); console.log(`  FAIL  ${name}\n        ${String(e.message).split('\n').slice(0, 12).join('\n        ')}\n        at ${page?.url?.()}\n        page: ${alive}\n        app is waiting for: ${[...waiting].map((r) => r.url()).join(', ') || 'nothing'}\n        server is answering: ${[...asked.values()].join(', ') || 'nothing'}`); shot(`FAIL-${failed.length}`); } }

console.log(`Android ${sh('getprop ro.build.version.release').trim()}, ${sh('dumpsys package com.google.android.webview').match(/versionName=([\d.]+)/)?.[1] ?? 'unknown'} web view`);
sh(`pm clear ${APP}`); adb('logcat', '-c'); adb('reverse', 'tcp:4000', `tcp:${relay.address().port}`); sh('settings put secure show_ime_with_hard_keyboard 1');
// A slow virtual phone starts with Android complaining about its own programs, on top of everything.
for (let i = 0; i < 5 && words().some((t) => /responding/.test(t)); i++) { await press(/^Wait$/); await wait(3000); }

await step('the app opens at the sign-in page', async () => { await open(); await page.getByRole('button', { name: 'Sign in' }).waitFor(); must(await page.evaluate(() => window.Capacitor?.getPlatform() === 'android'), 'not running inside the Android app'); await wait(2500); shot('1-sign-in');
  const { data, info } = await sharp(execFileSync(process.env.ADB ?? 'adb', ['exec-out', 'screencap -p'], { maxBuffer: 1 << 26 })).extract({ left: 400, top: 4, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true }); must(Math.max(...data.subarray(0, 3)) < 90, `the clock is white on a light strip (${[...data.subarray(0, info.channels)]})`); });
await step('the keyboard does not cover the password box', async () => {
  await page.getByLabel(/^password/i).scrollIntoViewIfNeeded(); await press(/^Password/); await until('the keyboard', () => /mInputShown=true/.test(sh('dumpsys input_method'))); await wait(900); shot('2-keyboard');
  const seen = await page.evaluate(() => { const b = document.activeElement.getBoundingClientRect(), v = window.visualViewport; return { type: document.activeElement.type, bottom: b.bottom, limit: v.offsetTop + v.height }; }); must(seen.type === 'password' && seen.bottom <= seen.limit, `covered: ${JSON.stringify(seen)}`); sh('input keyevent 4'); await wait(600); must(front().startsWith(APP), 'closing the keyboard left the app');
});
await step('a web account signs in and finds the same schools', async () => { await signIn('daniel@baobab.example'); const { schools } = await web('daniel@baobab.example'); must(schools.length === 2, 'expected two schools'); if (/\/s\//.test(page.url())) await click(/Change school/); for (const s of schools) await sees(s.name); await wait(500); shot('3-schools'); });
await step('a register taken with no connection reaches the server later', async () => {
  await page.goto('https://localhost/s/baobab-ridge'); await click('Attendance', 'link'); await page.locator('main a[href*="attendance"]').first().click(); const child = page.getByRole('radiogroup', { name: /^Attendance for/ }).first(); await child.waitFor(); const name = (await child.getAttribute('aria-label') ?? '').replace('Attendance for ', ''); await wait(500);
  const next = (await child.getByRole('radio', { name: 'Late' }).isChecked()) ? 'Absent' : 'Late';
  cable(false); await child.getByRole('radio', { name: next }).check(); const rest = page.getByRole('button', { name: 'Mark the rest present' }); if (await rest.isEnabled()) await rest.click(); await click('Save register'); await sees(/1 change waiting to be sent/); await wait(1500); shot('4-offline');
  cable(true); await page.reload(); const { schools, get } = await web('daniel@baobab.example'), id = schools.find((s) => s.slug === 'baobab-ridge').id, cls = page.url().match(/attendance\/([0-9a-f-]{36})/)[1], day = (await get(id, '')).today;
  await until(`${name} to be ${next} on the server`, async () => (await get(id, `/attendance/register?class_id=${cls}&on_date=${day}&session=day`)).students.find((s) => name.includes(s.first_name) && name.includes(s.last_name))?.status === next.toLowerCase(), 60_000);
  await until('the app to say so', async () => !(await page.getByText(/waiting to be sent|No connection/).count()), 30_000);
});
await step('closing and reopening keeps the person signed in', async () => { await restart(); await page.waitForURL(/\/s\/|\/schools/); await wait(800); });
await step('the sign-in token is not readable in the app’s files', async () => { must(token.length > 20, 'no token was seen'); const found = sh(`run-as ${APP} grep -rlF ${token} . 2>/dev/null; true`).trim(); must(!found, `found in ${found}`); must(sh(`run-as ${APP} ls shared_prefs`).length > 0, 'nothing was stored'); });
await step('the back button goes back, then leaves the app without closing it', async () => {
  await page.goto('https://localhost/s/baobab-ridge'); await click('Courses', 'link'); await page.waitForURL(/courses/); sh('input keyevent 4'); await page.waitForURL(/baobab-ridge\/?$/); must(front().startsWith(APP), 'the app closed too early');
  for (let i = 0; i < 12 && front().startsWith(APP); i++) { sh('input keyevent 4'); await wait(500); } must(!front().startsWith(APP), 'the app cannot be left'); must(sh(`pidof ${APP}; true`).trim(), 'the app was closed'); await open();
});
await step('signing out removes the token from the phone', async () => { await page.goto('https://localhost/account'); await click('Sign out'); await page.waitForURL(/login/); await restart(); await page.getByRole('button', { name: 'Sign in' }).waitFor(); });
await step('the scanner asks Android for the camera and shows a live picture', async () => {
  await signIn('grace@baobab.example'); await visit('/s/baobab-ridge/vision/scan', 'Start camera'); await click('Start camera'); await press(/while using the app/i);
  await page.waitForFunction(() => { const v = document.querySelector('video'); return v && v.videoWidth > 0 && !v.paused && v.currentTime > 0; }); await wait(700); shot('5-camera');
});
await step('a file goes to Android’s share sheet', async () => { await visit('/s/baobab-ridge/settings', 'Your data'); await click(/Download|Export/); await until('the share sheet', () => /chooser|resolver|intentresolver/i.test(front())); await wait(900); shot('6-share'); sh('input keyevent 4'); await until('the app again', () => front().startsWith(APP)); });
await step('choosing a file opens Android’s file picker', async () => { await page.getByLabel('Upload logo').locator('xpath=following-sibling::button').click(); await until('the file picker', () => /documentsui|photopicker|media/i.test(front())); sh('input keyevent 4'); await until('the app again', () => front().startsWith(APP)); });
await step('printing opens the page in the phone’s browser', async () => { await visit('/s/baobab-ridge/vision/cards', 'If found'); void page.getByRole('button', { name: 'Open in browser to print' }).click().catch(() => {}); await until('the browser', () => !front().startsWith(APP) && front()); must(/chrome|browser/i.test(front()), `opened ${front()}`); must(/dat=http:\/\/127\.0\.0\.1:4000/.test(sh('dumpsys activity activities')), 'it was not given the page’s address'); await open(); });
await step('with no server the app says so instead of showing a blank page', async () => { sh(`pm clear ${APP}`); await wait(1500); cable(false); await start(); await page.getByLabel(/email or username/i).fill('someone@example.org'); await page.getByLabel(/^password/i).fill('x'); await click('Sign in'); await sees(/could not be reached at http/); await wait(300); shot('7-no-server'); cable(true); });

await step('the app never crashed or froze', async () => { const bad = adb('logcat', '-d', '-b', 'all').split('\n').filter((l) => /FATAL EXCEPTION|ANR in com\.elimuvex|Process: com\.elimuvex|Fatal signal.*elimuvex/.test(l)); must(!bad.length, bad.slice(0, 12).join('\n')); });

console.log(`\n${passed} passed, ${failed.length} failed`); adb('reverse', 'tcp:4000', 'tcp:4000'); await device.close(); process.exit(failed.length ? 1 : 0);
