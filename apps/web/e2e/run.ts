// The main journeys through ELIMUVEX in a real browser, starting from an empty database and using only the interface.
// It builds its own database and runs its own server on port 4100, so the development database is never touched.
//   npm run build && npm run test:e2e          SHOTS=<folder> saves a picture when a step fails
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHmac } from 'node:crypto';
import type { Browser, Locator, Page } from 'playwright-core';
import sharp from 'sharp';

const PORT = 4100, BASE = `http://localhost:${PORT}`, API = resolve(import.meta.dirname, '../../api'), TMP = mkdtempSync(join(tmpdir(), 'evx-e2e-')), CAMERA = join(TMP, 'camera.y4m');
process.env.E2E_URL = BASE;
const { launch, signIn, PASSWORD } = await import('./browser.ts');
const env = { ...process.env, PG_DEV_DATABASE: 'elimuvex_e2e', PORT: String(PORT), RATE_LIMIT: 'off', ALLOW_SCHOOL_SIGNUP: 'true', STORAGE_DIR: join(TMP, 'files'), COOKIE_SAMESITE: '' };

let server: ChildProcess | undefined;
const up = async () => { server = spawn('node', ['dist/server.js'], { cwd: API, env, stdio: 'ignore' }); for (let i = 0; i < 60; i++) { if (await fetch(`${BASE}/api/v1/public/config`).then((r) => r.ok, () => false)) return; await new Promise((r) => setTimeout(r, 150)); } throw new Error('The server did not start. Run npm run build first.'); };
const down = async () => { const s = server; if (!s || s.exitCode !== null) return; const gone = new Promise((r) => s.once('exit', r)); s.kill('SIGTERM'); await gone; };

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const must = (ok: unknown, what: string) => { if (!ok) throw new Error(what); };
const sees = (at: Page | Locator, text: string | RegExp) => at.getByText(text).first().waitFor({ timeout: 8000 });
const unseen = async (at: Page | Locator, text: string | RegExp, what = `should not show ${text}`) => must(!(await at.getByText(text).count()), what);
const click = (at: Page | Locator, name: string | RegExp, role: 'button' | 'link' | 'tab' = 'button') => at.getByRole(role, { name, exact: typeof name === 'string' }).first().click({ timeout: 8000 });
const field = (at: Page | Locator, label: string) => at.getByLabel(new RegExp(`^${esc(label)}`)).first();
/** Fill a form by its visible labels, press the button, and wait for the dialog to go. */
async function fill(at: Page | Locator, values: Record<string, string | boolean>) {
  for (const [label, v] of Object.entries(values)) {
    const f = field(at, label); await f.waitFor({ timeout: 8000 });
    if (typeof v === 'boolean') await f.setChecked(v);
    else if ((await f.evaluate((e) => e.tagName)) === 'SELECT') { const o = f.locator('option').filter({ hasText: v }).first(); await o.waitFor({ state: 'attached', timeout: 8000 }); await f.selectOption(await o.getAttribute('value')); }
    else await f.fill(v);
  }
}
async function dialog(page: Page, open: string | RegExp, values: Record<string, string | boolean>, done: string) {
  await click(page, open); const d = page.getByRole('dialog'); await fill(d, values); await click(d, done);
  await d.waitFor({ state: 'detached', timeout: 8000 }).catch(async () => { throw new Error(`“${done}” was refused: ${(await d.locator('.err').allInnerTexts()).join(' ') || 'the dialog stayed open'}`); });
}
const invite = async (page: Page) => { await click(page, 'Invite'); const d = page.getByRole('dialog'); await click(d, 'Create invitation'); const l = await page.getByLabel('Invitation link').inputValue(); await click(page, 'Copy link and close'); return l; };

let browser: Browser; const errors: string[] = []; let passed = 0; const failed: string[] = []; let current: Page;
async function person(label: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true, permissions: ['camera'] }), p = await ctx.newPage(); p.setDefaultTimeout(10_000);
  p.on('pageerror', (e) => errors.push(`${label}: ${e.message}`)); return p;
}
async function step(what: string, page: Page, fn: () => Promise<unknown>) {
  if (failed.length) return; current = page; const t = Date.now();
  try { await fn(); passed++; console.log(`  ok    ${what} (${((Date.now() - t) / 1000).toFixed(1)}s)`); } catch (e) {
    failed.push(what); console.log(`  FAIL  ${what}\n        ${(e as Error).message.split('\n').slice(0, 6).join('\n        ')}\n        at ${page.url()}`);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, 'e2e-fail.png') }).catch(() => {});
  }
}
/** Six-digit code an authenticator app would show (RFC 6238). */
function totp(secret: string, at = Date.now()) {
  const bits = [...secret.replace(/[\s=]/g, '').toUpperCase()].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join(''), key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(at / 30_000))); const h = createHmac('sha1', key).update(m).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** Turn a picture into one frame of video, for Chromium to play as if it were the webcam. */
async function holdToCamera(png: Buffer) {
  const w = 640, h = 480, card = await sharp(png).resize({ width: 520, height: 400, fit: 'inside' }).toBuffer();
  const grey = await sharp({ create: { width: w, height: h, channels: 3, background: '#777' } }).composite([{ input: card }]).greyscale().raw().toBuffer(), step = grey.length / (w * h);
  const y = Buffer.alloc(w * h); for (let i = 0; i < y.length; i++) y[i] = 16 + Math.round(grey[i * step] * 0.859);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), y, Buffer.alloc((w * h) / 2, 128)]);
  writeFileSync(CAMERA, Buffer.concat([Buffer.from(`YUV4MPEG2 W${w} H${h} F10:1 Ip A1:1 C420jpeg\n`), frame, frame, frame]));
}

try {
  const made = spawnSync('npx', ['tsx', 'scripts/reset.ts', '--yes'], { cwd: API, env, encoding: 'utf8' }); must(made.status === 0, `Could not build the test database.\n${made.stderr}`);
  await up(); writeFileSync(CAMERA, ''); browser = await launch([`--use-file-for-fake-video-capture=${CAMERA}`]);
  const owner = await person('owner'), teacher = await person('teacher'), student = await person('student'), parent = await person('parent'), other = await person('other school');
  const home = `${BASE}/s/green-hill`; let teacherLink = '', parentLink = '', username = '', temporary = '', studentUrl = '';

  console.log('\nA new school');
  await step('sign up as a school owner, with the web address and currency worked out', owner, async () => {
    await owner.goto(`${BASE}/login`); await click(owner, 'Set up your school', 'link');
    await fill(owner, { 'School name': 'Green Hill' }); must((await field(owner, 'Web address').inputValue()) === 'green-hill', 'web address was not suggested');
    await fill(owner, { Country: 'Kenya', 'Time zone': 'Africa/Nairobi' }); must((await field(owner, 'Currency').inputValue()) === 'KES', 'currency did not follow the country');
    await fill(owner, { 'Your name': 'Olive Owner', 'Your email': 'olive@green.example', 'Choose a password': 'short' }); await click(owner, 'Create school'); await sees(owner, /at least 12/i);
    await fill(owner, { 'Choose a password': PASSWORD }); await click(owner, 'Create school'); await owner.waitForURL(home); await sees(owner, /Getting your school ready: 0 of 7/);
  });
  await step('set up the year, term, class, subject and school day', owner, async () => {
    await owner.goto(`${home}/setup`);
    await dialog(owner, 'Add year', { Name: 'This year', 'First day': day(-60), 'Last day': day(200) }, 'Save'); await dialog(owner, 'Add term', { 'First day': day(-60), 'Last day': day(60) }, 'Save');
    await click(owner, 'Classes', 'tab'); await dialog(owner, 'Add grade level', { Name: 'Grade 7' }, 'Save'); await dialog(owner, 'Add class', { 'Class name': '7 Blue', 'Grade level': 'Grade 7' }, 'Save');
    await click(owner, 'Subjects', 'tab'); await dialog(owner, 'Add subject', { Subject: 'Mathematics', 'Short code': 'MAT' }, 'Save');
    await click(owner, 'School day', 'tab'); await dialog(owner, 'Add period', { Starts: '08:00', Ends: '08:40' }, 'Save'); await sees(owner, 'Period 1');
  });
  await step('add a teacher and invite them', owner, async () => {
    await owner.goto(`${home}/staff`); await dialog(owner, 'Add staff member', { 'Full name': 'Tom Teacher', 'Job title': 'Maths teacher', Email: 'tom@green.example' }, 'Save'); await sees(owner, 'Maths teacher');
    await click(owner, 'Invite'); const d = owner.getByRole('dialog'); await fill(d, { Teacher: true }); await click(d, 'Create invitation'); teacherLink = await owner.getByLabel('Invitation link').inputValue(); await click(owner, 'Copy link and close');
    await owner.goto(`${home}/setup?tab=classes`); await click(owner.getByRole('row', { name: /7 Blue/ }), 'Edit'); const e = owner.getByRole('dialog'); await fill(e, { 'Class teacher': 'Tom Teacher' }); await click(e, 'Save'); await e.waitFor({ state: 'detached' });
    await click(owner, 'Courses', 'tab'); await dialog(owner, 'Add subjects', { Mathematics: true }, 'Add'); await owner.getByLabel('Teacher for Mathematics').selectOption({ label: 'Tom Teacher' }); await sees(owner, 'Teacher saved');
    await click(owner, 'Timetable', 'tab'); await owner.getByRole('button', { name: /Add/ }).first().click(); const t = owner.getByRole('dialog'); await fill(t, { Course: 'Mathematics' }); await click(t, 'Add lesson'); await sees(owner, 'Lesson added');
  });
  await step('add a student, a guardian, and sign-ins for both', owner, async () => {
    for (const [first, last] of [['Sam', 'Student'], ['Zoe', 'Second']]) { await owner.goto(`${home}/students`); await dialog(owner, 'Add student', { 'First name': first, 'Last name': last, 'Date of birth': '2013-04-05', Class: '7 Blue' }, 'Add student'); await owner.waitForURL(/students\/[0-9a-f-]{36}/); if (first === 'Sam') studentUrl = owner.url(); }
    await owner.goto(studentUrl); await dialog(owner, 'Add guardian', { 'Full name': 'Pat Parent', Relationship: 'Mother', Phone: '+254700000001', Email: 'pat@family.example' }, 'Save'); await sees(owner, 'Pat Parent'); parentLink = await invite(owner);
    await click(owner, 'Create sign-in'); await click(owner.getByRole('dialog'), 'Create sign-in'); await sees(owner, 'Give these to the student');
    [username, temporary] = await owner.getByRole('dialog').locator('dd.code').allInnerTexts(); await click(owner, 'Done'); must(username.endsWith('@green-hill'), `odd username ${username}`);
  });
  await step('everyone joins; an invitation works once', teacher, async () => {
    for (const [p, link] of [[teacher, teacherLink], [parent, parentLink]] as const) { await p.goto(link); await fill(p, { 'Choose a password': PASSWORD }); await click(p, 'Join school'); await p.waitForURL(home); }
    const late = await person('late'); await late.goto(teacherLink); await sees(late, 'This invitation does not work'); await late.context().close();
    await student.goto(`${BASE}/login`); await fill(student, { 'Email or username': username, Password: temporary }); await click(student, 'Sign in'); await sees(student, 'Choose your own password');
    await fill(student, { 'Password you were given': temporary, 'Your new password': PASSWORD }); await click(student, 'Save and continue'); await sees(student, 'Your record');
    must(await student.locator('.nav a[aria-current=page]', { hasText: 'Home' }).count(), 'Home is not marked as the current page');
  });

  console.log('\nLearning');
  await step('a teacher publishes a lesson and sets work', teacher, async () => {
    await teacher.goto(`${home}/courses`); await click(teacher, /Mathematics/, 'link'); await click(teacher, 'Write a lesson', 'link').catch(() => click(teacher, 'Write a lesson'));
    await fill(teacher, { Title: 'Fractions' }); await teacher.locator('textarea').fill('# Halves\nCut it in **two**.'); await click(teacher, 'Publish to class'); await teacher.getByRole('heading', { name: 'Halves' }).waitFor();
    await teacher.goto(`${home}/courses`); await click(teacher, /Mathematics/, 'link'); await click(teacher, 'Assignments', 'tab');
    await click(teacher, /Set an assignment|Set assignment/); const d = teacher.getByRole('dialog'); await fill(d, { Title: 'Ten sums', Visibility: 'Published to the class' }); await click(d, 'Save'); await teacher.waitForURL(/assignments\//);
  });
  await step('the student reads it, hands work in, and the teacher marks it', student, async () => {
    await student.goto(home); await click(student, /Ten sums/, 'link'); await fill(student, { 'Your answer': 'Half of ten is five.' }); await click(student, 'Hand in'); await sees(student, 'Handed in');
    await teacher.reload(); await sees(teacher, 'Half of ten is five.'); await fill(teacher, { 'Marks out of': '88', Feedback: 'Good working.' }); await click(teacher, 'Save mark'); await sees(teacher, '88 of 100');
    await student.reload(); await sees(student, 'Good working.'); await parent.goto(student.url()); await sees(parent, 'Good working.');
  });
  await step('exam marks stay hidden until published, then reach the parent’s report card', owner, async () => {
    await owner.goto(`${home}/exams`); await click(owner, 'Create exam'); let d = owner.getByRole('dialog'); await fill(d, { Name: 'End of term', Term: 'Term 1' }); await click(d, 'Create exam'); await owner.waitForURL(/exams\//); const exam = owner.url();
    await click(owner, 'Add papers'); d = owner.getByRole('dialog'); for (const c of await d.getByRole('checkbox').all()) await c.check(); await fill(d, { 'Each paper is out of': '50' }); await click(d, 'Add papers'); await d.waitFor({ state: 'detached' });
    await teacher.goto(exam); await click(teacher, 'Mathematics', 'link'); await teacher.getByLabel('Marks for Sam Student').fill('51'); await sees(teacher, 'Above 50'); await teacher.getByLabel('Marks for Sam Student').fill('40'); await teacher.getByLabel('Marks for Zoe Second').fill('20'); await click(teacher, 'Save marks'); await sees(teacher, 'Marks saved');
    await parent.goto(`${home}/exams`); await sees(parent, 'No results published yet');
    await owner.reload(); await click(owner, 'Publish results'); await click(owner.getByRole('dialog'), /Publish/); await sees(owner, 'Published');
    await parent.reload(); await click(parent, /Sam’s report card/, 'link'); await sees(parent, '40 / 50'); await sees(parent, 'Place 1 of 2'); await unseen(parent, 'Zoe');
    await teacher.reload(); await sees(teacher, /these marks are locked/);
  });

  console.log('\nCampus');
  await step('fees: bill a class, record a payment, and the parent sees the balance', owner, async () => {
    await owner.goto(`${home}/finance?tab=fees`); await dialog(owner, 'Add fee', { Fee: 'Tuition', Amount: '12500.50' }, 'Save');
    await click(owner, 'Bill students'); let d = owner.getByRole('dialog'); for (const c of await d.getByRole('checkbox').all()) await c.check(); await fill(d, { 'Due by': day(14) }); await click(d, 'Create invoices'); await sees(owner, '2 invoices created');
    await owner.goto(`${home}/finance?tab=invoices`); await click(owner.getByRole('row', { name: /Sam Student/ }), /INV-/, 'link'); await click(owner, 'Record payment'); d = owner.getByRole('dialog'); await fill(d, { 'Amount received': '2500.50', 'How it was paid': 'Mobile money' }); await click(d, 'Save payment'); await sees(d, 'Fill this in'); await fill(d, { 'Transaction reference': 'QWE123' }); await click(d, 'Save payment'); await sees(owner, 'Part paid');
    await parent.goto(home); await sees(parent, /10,000\.00 to pay/); await parent.goto(`${home}/finance`); await unseen(parent, 'Zoe');
  });
  await step('the camera reads a printed ID card and marks the student present', owner, async () => {
    await owner.goto(`${home}/vision/cards`); await click(owner, 'Issue 2 cards');
    const card = owner.locator('.idcard').filter({ hasText: 'Sam Student' }); await card.waitFor(); await owner.waitForTimeout(400); await holdToCamera(await card.screenshot());
    await owner.goto(`${home}/vision/scan`); await sees(owner, /switched off for this school/); await click(owner, 'Turn it on in Settings', 'link'); await click(owner, 'Turn on'); await sees(owner, 'Turned on');
    await owner.goto(`${home}/vision/scan`); await click(owner, 'Start camera'); await owner.locator('main').getByText('Sam Student').waitFor({ timeout: 15_000 });
    await owner.goto(`${home}/vision`); await sees(owner, 'Sam Student'); await teacher.goto(`${home}/attendance`); await click(teacher, '7 Blue', 'link'); await sees(teacher, /Scanned in at/);
  });
  await step('a safeguarding worry reaches the lead and no teacher', student, async () => {
    await student.goto(`${home}/safeguarding`); await click(student, 'Tell someone'); const d = student.getByRole('dialog');
    for (const s of await d.locator('select').all()) if (!(await s.inputValue())) await s.selectOption({ index: 1 }); await d.locator('textarea').first().fill('WORRY-TEXT someone is bullying me'); await click(d, 'Send'); await sees(student, /SG-/);
    await owner.goto(`${home}/safeguarding`); await click(owner, /SG-/, 'link'); await sees(owner, /WORRY-TEXT/);
    await teacher.goto(`${home}/safeguarding`); await teacher.waitForLoadState('networkidle'); await unseen(teacher, /SG-\d|WORRY/); await owner.goto(`${home}/audit`); await sees(owner, 'Opened: Safeguarding case');
  });

  console.log('\nOffline');
  await step('with the server switched off, the app still opens and a register can be taken', teacher, async () => {
    await teacher.goto(home); await teacher.evaluate(() => navigator.serviceWorker.ready.then(() => 1)); await teacher.reload(); await teacher.goto(`${home}/attendance`); await click(teacher, '7 Blue', 'link'); await sees(teacher, 'Zoe Second'); await teacher.waitForTimeout(300);
    await down(); await teacher.reload(); await sees(teacher, 'Zoe Second'); await sees(teacher, /No connection. Showing what was saved at/);
    await teacher.getByRole('radiogroup', { name: 'Attendance for Zoe Second' }).getByRole('radio', { name: 'Absent' }).check(); await click(teacher, 'Save register'); await sees(teacher, '1 change waiting to be sent.');
    const disk = await teacher.evaluate(() => new Promise<string>((ok) => { const r = indexedDB.open('elimuvex'); r.onsuccess = () => { const out: string[] = [], t = r.result.transaction(['cache', 'queue']); for (const s of ['cache', 'queue']) t.objectStore(s).getAll().onsuccess = (e: any) => { for (const x of e.target.result) for (const b of [x.data, x.body?.data]) if (b) out.push(new TextDecoder('latin1').decode(b)); }; t.oncomplete = () => ok(out.join('')); }; }));
    must(disk.length > 200, 'nothing was stored'); must(!/Zoe|absent|7 Blue/.test(disk), 'readable student data on the device');
  });
  await step('it sends itself when the server returns, once', teacher, async () => {
    await up(); await teacher.reload(); await sees(teacher, /Taken at .* by Tom Teacher/); await parent.goto(home); await sees(parent, 'In school today');
    await owner.goto(`${home}/attendance`); await owner.getByRole('row', { name: /7 Blue.*1 of 2/ }).waitFor();
  });
  await step('signing out leaves nothing behind on the device', teacher, async () => {
    await teacher.goto(`${BASE}/schools`); await click(teacher, 'Sign out'); await teacher.waitForURL(/login/);
    must((await teacher.evaluate(() => new Promise<number>((ok) => { const r = indexedDB.open('elimuvex'); r.onsuccess = () => { let n = 0; const t = r.result.transaction(['cache', 'queue', 'keys']); for (const s of ['cache', 'queue', 'keys']) t.objectStore(s).count().onsuccess = (e: any) => { n += e.target.result; }; t.oncomplete = () => ok(n); }; }))) === 0, 'the offline store was not emptied');
    await teacher.goto(home); await teacher.waitForURL(/login/);
  });

  console.log('\nBetween schools, and sign-in');
  await step('another school’s owner cannot open this one', other, async () => {
    await other.goto(`${BASE}/register`); await fill(other, { 'School name': 'Far Away', Country: 'Kenya', 'Your name': 'Fay', 'Your email': 'fay@far.example', 'Choose a password': PASSWORD }); await click(other, 'Create school'); await other.waitForURL(/far-away/);
    await other.goto(studentUrl); await other.waitForLoadState('networkidle'); await unseen(other, /Sam|Pat Parent|Green Hill/); await other.goto(studentUrl.replace('green-hill', 'far-away')); await sees(other, /not found|could not be loaded|no .* here/i); await unseen(other, /Sam Student/);
  });
  await step('one person works in two schools and switches between them', other, async () => {
    await other.goto(`${BASE}/s/far-away/staff`); await dialog(other, 'Add staff member', { 'Full name': 'Tom Teacher', 'Job title': 'Visiting teacher', Email: 'tom@green.example' }, 'Save'); await click(other, 'Invite'); const d = other.getByRole('dialog'); await fill(d, { Teacher: true }); await click(d, 'Create invitation'); const link = await other.getByLabel('Invitation link').inputValue();
    await teacher.goto(link); await fill(teacher, { 'Your ELIMUVEX password': PASSWORD }); await click(teacher, 'Join school'); await teacher.waitForURL(/far-away/); await click(teacher, /Far Away. Change school/); await click(teacher.getByRole('dialog'), /Green Hill/, 'link'); await teacher.waitForURL(home); await teacher.goto(`${home}/students`); await sees(teacher, 'Sam Student');
    await teacher.goto(`${BASE}/s/far-away/students`); await teacher.waitForLoadState('networkidle'); await unseen(teacher, 'Sam Student');
  });
  await step('two-step sign-in is asked for once switched on', owner, async () => {
    await owner.goto(`${BASE}/account`); await click(owner, 'Turn on'); const d = owner.getByRole('dialog');
    const secret = await d.locator('.code').filter({ hasText: /^[A-Z2-7 ]{16,}$/ }).first().innerText(); await fill(d, { 'Code shown in the app': totp(secret) }); await click(d, 'Turn on'); await sees(owner, /recovery codes/i);
    const again = await person('owner again'); await again.goto(`${BASE}/login`); await fill(again, { 'Email or username': 'olive@green.example', Password: PASSWORD }); await click(again, 'Sign in'); await fill(again, { 'Sign-in code': '000000' }); await click(again, 'Sign in'); await sees(again, /code/i); must(again.url().includes('login'), 'a wrong code was accepted');
    await fill(again, { 'Sign-in code': totp(secret, Date.now() + 30_000) }); await click(again, 'Sign in'); await again.waitForURL(/\/s\/|\/schools/); await again.context().close();
  });
  await step('a family applies online without an account', other, async () => {
    const f = await person('family'); await owner.goto(`${home}/admissions`); await click(owner, /Open applications/); await owner.getByRole('button', { name: /Close applications/ }).waitFor();
    await f.goto(`${BASE}/apply/green-hill`); await sees(f, 'Apply to Green Hill'); await fill(f, { 'Child’s first name': 'Nia', 'Child’s last name': 'New', 'Date of birth': '2014-01-01', 'Applying for': 'Grade 7', 'Your name': 'Neo New', 'Your relationship': 'Father', 'Your phone': '+254700000002' });
    await click(f, 'Send application'); await sees(f, /APP-/); await owner.reload(); await sees(owner, 'Nia New'); await f.context().close();
  });
  await step('the page works by keyboard: skip link, dialog focus and Escape', owner, async () => {
    await owner.goto(`${home}/students`); await owner.getByRole('button', { name: 'Add student' }).waitFor(); await owner.evaluate(() => (document.activeElement as HTMLElement)?.blur()); await owner.keyboard.press('Tab'); must((await owner.evaluate(() => document.activeElement?.textContent)) === 'Skip to content', 'first Tab is not the skip link');
    await owner.getByRole('button', { name: 'Add student' }).focus(); await owner.keyboard.press('Enter'); await owner.getByRole('dialog').waitFor(); for (let i = 0; i < 40; i++) await owner.keyboard.press('Tab'); must(await owner.evaluate(() => !!document.activeElement?.closest('dialog, [role=dialog]') || document.activeElement === document.body), 'focus left the dialog');
    await owner.keyboard.press('Escape'); await owner.getByRole('dialog').waitFor({ state: 'detached' }); must((await owner.evaluate(() => document.activeElement?.textContent))?.includes('Add student'), 'focus did not return to the button');
  });
  await step('removing something asks first, and Keep keeps it', owner, async () => {
    await owner.goto(`${home}/calendar`); await dialog(owner, 'Add event', { Event: 'Sports day', Starts: new Date(Date.now() + 3_600_000).toISOString().slice(0, 16), Ends: new Date(Date.now() + 7_200_000).toISOString().slice(0, 16) }, 'Save'); await sees(owner, 'Sports day');
    const open = async () => { await owner.getByRole('button', { name: /^Edit/ }).first().click(); return owner.getByRole('dialog'); };
    let d = await open(); await d.getByRole('button', { name: 'Remove event' }).dblclick(); await owner.waitForTimeout(600); await click(d, 'Keep'); await d.getByRole('button', { name: 'Remove event' }).waitFor(); must((await owner.evaluate(() => document.activeElement?.textContent)) === 'Remove event', 'focus was lost after Keep'); await owner.keyboard.press('Escape'); await owner.reload(); await sees(owner, 'Sports day');
    d = await open(); await click(d, 'Remove event'); await owner.waitForTimeout(600); await click(d, 'Yes, remove'); await owner.getByText('Event removed').waitFor(); await owner.reload(); await owner.waitForLoadState('networkidle'); await unseen(owner, 'Sports day');
  });
} catch (e) { failed.push((e as Error).message); console.error(e); } finally { await browser!?.close(); await down(); }
if (errors.length) { failed.push('script errors'); console.log(`\nScript errors:\n  ${[...new Set(errors)].join('\n  ')}`); }
console.log(`\n${passed} passed, ${failed.length} failed`); process.exit(failed.length ? 1 : 0);
