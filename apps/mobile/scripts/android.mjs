// Prepares the Android project, on Windows, macOS or Linux. Run from the main elimuvex folder:
//   npm run android:local                                 test build: talks to ELIMUVEX on this computer, through the USB cable
//   npm run android:server https://school.example.org     build for your real server
//   npm run android:phone                                 joins the plugged-in phone to this computer again, after replugging the cable
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const mobile = join(import.meta.dirname, '..'), web = join(mobile, '../web'), require = createRequire(import.meta.url), port = Number(process.env.PORT ?? 4000);
const stop = (text) => { console.error(`\n${text}\n`); process.exit(1); };
/** Runs a tool's own script with this Node, because npm's command files behave differently on Windows. */
function run(tool, script, args, cwd, env = {}) {
  let file;
  try { file = join(dirname(require.resolve(`${tool}/package.json`)), script); } catch { stop('Some packages are missing. Run  npm install  in the main elimuvex folder first.'); }
  if (spawnSync(process.execPath, [file, ...args], { cwd, stdio: 'inherit', env: { ...process.env, ...env } }).status !== 0) stop('That step failed. The reason is just above.');
}
function prepare(server, env = {}) {
  console.log(`Building the app for ${server}\n`);
  run('vite', 'bin/vite.js', ['build', '--mode', 'native', '--logLevel', 'warn'], web, { VITE_API_URL: server, ...env });
  run('@capacitor/cli', 'bin/capacitor', ['sync', 'android'], mobile);
  console.log(`\nReady. The Android project is in:\n\n    ${join(mobile, 'android')}\n\nIt talks to ${server}. In Android Studio, open that folder and press Run.`);
}
function adb() {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb', local = join(mobile, 'android/local.properties');
  const written = existsSync(local) ? /^sdk\.dir=(.*)$/m.exec(readFileSync(local, 'utf8'))?.[1]?.trim().replace(/\\(.)/g, '$1') : '';
  const sdk = [written, process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk'), join(homedir(), 'Library/Android/sdk'), join(homedir(), 'Android/Sdk')];
  return sdk.filter(Boolean).map((d) => join(d, 'platform-tools', exe)).find(existsSync) ?? stop('The Android SDK was not found. Open Android Studio once and let it finish installing, then try again.');
}
async function phone() {
  const tool = adb(), lines = execFileSync(tool, ['devices'], { encoding: 'utf8' }).split(/\r?\n/).slice(1).filter((l) => l.includes('\t')).map((l) => l.split('\t'));
  if (lines.some(([, state]) => state === 'unauthorized')) stop('The phone is asking for permission. Unlock it, tap Allow on "Allow USB debugging?", then run this again.');
  const ready = lines.filter(([, state]) => state === 'device').map(([id]) => id);
  if (!ready.length) stop('No phone was found. Check the cable (some only charge), and that USB debugging is on. See docs/ANDROID.md.');
  for (const id of ready) { execFileSync(tool, ['-s', id, 'reverse', `tcp:${port}`, `tcp:${port}`]); console.log(`Phone ${id} can now reach this computer.`); }
  const up = await fetch(`http://127.0.0.1:${port}/readyz`).then((r) => r.ok, () => false);
  console.log(up ? 'ELIMUVEX is running on this computer. Open the ELIMUVEX Test app on the phone.' : '\nELIMUVEX is not running on this computer yet. In another Command Prompt, in the main elimuvex folder, run:\n\n    npm run db:start\n    npm start');
}

const [what, address] = process.argv.slice(2);
if (what === 'local') prepare(`http://127.0.0.1:${port}`, { ELIMUVEX_LOCAL: '1' });
else if (what === 'server') {
  if (!/^https:\/\/[\w.-]+(:\d+)?\/?$/.test(address ?? '')) stop('Give the https address of your ELIMUVEX server, for example:\n\n    npm run android:server https://school.example.org');
  prepare(address.replace(/\/$/, ''));
} else if (what === 'phone') await phone();
else stop('Use one of:  npm run android:local   npm run android:server <address>   npm run android:phone');
