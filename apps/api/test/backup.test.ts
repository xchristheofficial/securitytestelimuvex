// The real backup tool against the real database. Needs pg_dump at least as new as the server; set PG_BIN if it is not on the PATH.
import { execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, expect, test } from 'vitest';
import { makeSchool } from './fixture.ts';
import { config } from '../src/config.ts';

const RESTORED = 'elimuvex_test_restored', box = mkdtempSync(join(tmpdir(), 'evx-backup-')), backups = join(box, 'out'), files = join(box, 'files');
const admin = new pg.Client(config.adminDatabaseUrl); await admin.connect();
const server = Math.floor(Number((await admin.query('show server_version_num')).rows[0].server_version_num) / 10_000);
const client = (() => { try { return Number(/(\d+)\./.exec(String(execFileSync(process.env.PG_BIN ? join(process.env.PG_BIN, 'pg_dump') : 'pg_dump', ['--version'])))![1]); } catch { return 0; } })();
if (client < server && process.env.CI) throw new Error(`Backups must be tested in CI: install the PostgreSQL ${server} client tools (found ${client || 'none'}).`);
const run = (args: string[], env: Record<string, string> = {}) => new Promise<{ code: number; text: string }>((done) => {
  execFile('npx', ['tsx', 'scripts/backup.ts', ...args], { cwd: join(import.meta.dirname, '..'), env: { ...process.env, BACKUP_DIR: backups, BACKUP_KEEP: '2', STORAGE_DIR: files, ...env } }, (e, out, err) => done({ code: e ? Number(e.code) : 0, text: out + err }));
});
afterAll(async () => { await admin.query(`drop database if exists ${RESTORED} with (force)`); await admin.end(); rmSync(box, { recursive: true, force: true }); });

test.skipIf(client < server)(`a backup restores completely, and is refused when altered or opened with another key (pg_dump ${client}, server ${server})`, async () => {
  const s = await makeSchool(), id = randomBytes(16).toString('hex'), secret = `PLAIN-${id}`;
  mkdirSync(join(files, 'a'), { recursive: true }); writeFileSync(join(files, 'a', id), secret); mkdirSync(backups);
  for (const old of ['20200101-000000', '20200102-000000', '20200103-000000']) writeFileSync(join(backups, `elimuvex-${old}.evxb`), 'old');
  writeFileSync(join(backups, 'notes.txt'), 'mine'); writeFileSync(join(backups, 'elimuvex-20200101-000000.evxb.part'), 'cut short');

  const made = await run([]); expect(made.text).toContain('1 uploaded files, checked'); expect(made.code).toBe(0);
  const left = readdirSync(backups).sort(), name = left.find((f) => /^elimuvex-20[3-9]\d|^elimuvex-202[1-9]/.test(f))!;
  expect(left).toEqual(['elimuvex-20200103-000000.evxb', name, 'notes.txt']);
  const file = join(backups, name), bytes = readFileSync(file);
  expect(bytes.includes(secret)).toBe(false); expect(bytes.includes('CREATE TABLE')).toBe(false);

  const bad = Buffer.from(bytes); bad[bad.length >> 1]! ^= 1; writeFileSync(join(box, 'bad'), bad); writeFileSync(join(box, 'cut'), bytes.subarray(0, -40));
  expect((await run(['verify', join(box, 'bad')])).code).toBe(1); expect((await run(['verify', join(box, 'cut')])).code).toBe(1);
  expect((await run(['verify', file], { BACKUP_KEY: randomBytes(32).toString('base64') })).text).toContain('BACKUP_KEY');
  expect((await run(['restore', file])).text).toContain('is not empty');

  await admin.query(`drop database if exists ${RESTORED} with (force)`);
  const back = await run(['restore', file], { PG_DEV_DATABASE: RESTORED, STORAGE_DIR: join(box, 'files2') }); expect(back.text).toContain('Restored'); expect(back.code).toBe(0);
  expect(readFileSync(join(box, 'files2', 'a', id), 'utf8')).toBe(secret);
  // The isolation rules came back too: the server's own login sees nothing until it says which school it is acting for.
  const u = new URL(config.databaseUrl); u.pathname = `/${RESTORED}`; const app = new pg.Client(u.href); await app.connect();
  const seen = await app.query('select count(*)::int as n from students').then((r) => r.rows[0].n, () => 'refused'); await app.end(); expect([0, 'refused']).toContain(seen);
  const o = new URL(config.adminDatabaseUrl); o.pathname = `/${RESTORED}`; const all = new pg.Client(o.href); await all.connect();
  expect((await all.query('select count(*)::int as n from schools where id = $1', [s.owner.schoolId])).rows[0].n).toBe(1); await all.end();
}, 120_000);
