// A real local PostgreSQL for development, without Docker. Data lives in .data/postgres.
import EmbeddedPostgres from 'embedded-postgres';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { config } from '../src/config.ts';

const port = Number(process.env.PG_DEV_PORT ?? 5439);
const admin = new pg.Client({ connectionString: config.adminDatabaseUrl });
const running = await admin.connect().then(() => true, () => false);
await admin.end().catch(() => {});
if (running) { console.log(`PostgreSQL is already running on ${port}`); process.exit(0); }

const databaseDir = resolve(config.repoRoot, '.data/postgres');
const db = new EmbeddedPostgres({ databaseDir, port, user: 'postgres', password: 'postgres', persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {} });
if (!existsSync(resolve(databaseDir, 'PG_VERSION'))) await db.initialise();
if (process.platform === 'win32') {
  // Windows ends a program's direct children with it, and PostgreSQL refuses to run directly as an administrator. pg_ctl solves both.
  const { pg_ctl } = await import('@embedded-postgres/windows-x64' as string), log = resolve(databaseDir, '../postgres.log');
  const code = await new Promise((done) => spawn(pg_ctl, ['start', '-w', '-D', databaseDir, '-l', log, '-o', `-p ${port}`], { stdio: 'ignore', windowsHide: true }).on('error', done).on('exit', done));
  if (code !== 0) { console.error(`PostgreSQL did not start (${code}).\n${existsSync(log) ? readFileSync(log, 'utf8').slice(-1500) : ''}`); process.exit(1); }
  console.log(`PostgreSQL started on ${port}, data in ${databaseDir}. It keeps running until you restart or sign out of Windows.`);
  process.exit(0);
}
await db.start();
console.log(`PostgreSQL started on ${port}, data in ${databaseDir}`);
if (process.argv.includes('--foreground')) setInterval(() => {}, 1 << 30);
else { (db as any).process?.unref?.(); process.exit(0); }
