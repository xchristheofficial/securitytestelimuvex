/**
 * Backup runner — the programmatic API behind the Owner Control Centre.
 *
 * This wraps the encryption container and pg_dump/pg_restore logic that the
 * standalone `scripts/backup.ts` CLI performs, so the API can create, verify
 * and restore backups on demand. The `.evxb` format, AES-256-GCM sealing and
 * read-back verification are identical; only the entry point differs.
 *
 * Requirements: pg_dump and pg_restore (PostgreSQL client tools, v16+) must
 * be installed, or PG_BIN set to their folder. This is a deployment
 * requirement, not optional.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import pg from 'pg';
import { config } from './config.ts';
import { bootstrap } from '../scripts/migrate.ts';
import type { Tx } from './db.ts';

const MAGIC = Buffer.from('EVXB1\n'), CHUNK = 1 << 20;
const tool = (n: string) => (process.env.PG_BIN ? join(process.env.PG_BIN, n) : n);

/** pg_dump must see every school's rows, so it uses the administrator connection. */
const link = (database?: string) => {
  const u = new URL(process.env.BACKUP_DATABASE_URL ?? config.adminDatabaseUrl);
  u.pathname = `/${database ?? new URL(config.ownerDatabaseUrl).pathname.slice(1)}`;
  return u;
};
const connection = (u: URL) => {
  const p = new URL(u);
  p.password = '';
  return { url: p.href, env: { ...process.env, PGPASSWORD: decodeURIComponent(u.password) } };
};
const finished = async (p: ChildProcess, name: string) => {
  let err = '';
  p.stderr!.on('data', (d) => { err += d; });
  const [code] = await once(p, 'close');
  if (code) throw new Error(`${name} failed: ${err.trim().split('\n').slice(0, 6).join('\n')}`);
};
const missing = (name: string) => (e: any) => {
  if (e.code === 'ENOENT') throw new Error(`${name} was not found. Install the PostgreSQL client tools, or set PG_BIN to their folder.`);
  throw e;
};

const nonce = (salt: Buffer, n: number) => { const b = Buffer.alloc(12); salt.copy(b); b.writeUInt32BE(n, 8); return b; };

class Sealer {
  private pending: Buffer[] = []; private size = 0; private n = 0; private salt = randomBytes(8);
  constructor(private out: NodeJS.WritableStream) { out.write(Buffer.concat([MAGIC, this.salt])); }
  private async flush(piece: Buffer, last: boolean) {
    const c = createCipheriv('aes-256-gcm', config.backupKey(), nonce(this.salt, this.n++));
    c.setAAD(Buffer.from([last ? 1 : 0]));
    const body = Buffer.concat([c.update(piece), c.final(), c.getAuthTag()]);
    const head = Buffer.alloc(4); head.writeUInt32BE(body.length);
    if (!this.out.write(Buffer.concat([head, body]))) await once(this.out, 'drain');
  }
  async write(b: Buffer) {
    this.pending.push(b); this.size += b.length;
    while (this.size >= CHUNK) {
      const all = Buffer.concat(this.pending);
      await this.flush(all.subarray(0, CHUNK), false);
      const rest = Buffer.from(all.subarray(CHUNK));
      this.pending = [rest]; this.size = rest.length;
    }
  }
  async entry(name: string, from: AsyncIterable<Buffer>) {
    const n = Buffer.from(name), h = Buffer.alloc(4); h.writeUInt32BE(n.length);
    await this.write(Buffer.concat([h, n]));
    for await (const b of from) {
      const l = Buffer.alloc(4); l.writeUInt32BE(b.length);
      if (b.length) { await this.write(l); await this.write(b); }
    }
    await this.write(Buffer.alloc(4));
  }
  async end() { await this.flush(Buffer.concat(this.pending), true); this.out.end(); await once(this.out, 'finish'); }
}

async function* opened(file: string): AsyncGenerator<Buffer> {
  let buf = Buffer.alloc(0), n = 0, salt: Buffer | null = null, done = false;
  for await (const d of createReadStream(file, { highWaterMark: CHUNK })) {
    buf = Buffer.concat([buf, d as Buffer]);
    if (!salt) {
      if (buf.length < MAGIC.length + 8) continue;
      if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('This is not an ELIMUVEX backup.');
      salt = Buffer.from(buf.subarray(MAGIC.length, MAGIC.length + 8));
      buf = buf.subarray(MAGIC.length + 8);
    }
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE()) {
      const body = buf.subarray(4, 4 + buf.readUInt32BE());
      let plain: Buffer | undefined;
      if (done) throw new Error('This backup has extra data at the end.');
      for (const last of [0, 1]) {
        const c = createDecipheriv('aes-256-gcm', config.backupKey(), nonce(salt, n));
        c.setAAD(Buffer.from([last])); c.setAuthTag(body.subarray(-16));
        try { plain = Buffer.concat([c.update(body.subarray(0, -16)), c.final()]); done = !!last; break; } catch { /* try as the last chunk */ }
      }
      if (!plain) throw new Error(n ? 'This backup is damaged and cannot be trusted.' : 'This backup cannot be opened. Either BACKUP_KEY is not the key it was made with, or the file is damaged.');
      n++; buf = buf.subarray(4 + buf.readUInt32BE()); yield plain;
    }
  }
  if (!done || buf.length) throw new Error('This backup is incomplete.');
}

async function read(file: string, each: (name: string, pieces: AsyncIterable<Buffer>) => Promise<void>) {
  const src = opened(file); let buf: Buffer = Buffer.alloc(0);
  const take = async (n: number): Promise<Buffer | null> => {
    const parts = [buf]; let have = buf.length;
    while (have < n) {
      const r = await src.next();
      if (r.done) { if (have) throw new Error('This backup is incomplete.'); return null; }
      parts.push(r.value); have += r.value.length;
    }
    const all = parts.length > 1 ? Buffer.concat(parts) : buf;
    buf = all.subarray(n); return all.subarray(0, n);
  };
  for (;;) {
    const h = await take(4); if (!h) return;
    const name = (await take(h.readUInt32BE()))!.toString();
    let open = true;
    const pieces = (async function* () { for (;;) { const l = (await take(4))!.readUInt32BE(); if (!l) { open = false; return; } yield (await take(l))!; } })();
    await each(name, pieces);
    if (open) for await (const _ of pieces) { /* skip what the caller did not read */ }
  }
}

async function pour(from: AsyncIterable<Buffer>, to: NodeJS.WritableStream) {
  let ok = true;
  to.on('error', () => { ok = false; });
  for await (const b of from) if (ok && !to.write(b)) await Promise.race([once(to, 'drain'), once(to, 'close')]).catch(() => {});
  to.end();
}

const walk = (d: string): string[] =>
  existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])) : [];

const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;

export function backupDir(): string {
  return resolve(config.repoRoot, process.env.BACKUP_DIR ?? 'backups');
}

export interface BackupRun {
  id: string; status: string; trigger: string; destination: string;
  file_name: string | null; size_bytes: number | null; tables: number | null; files: number | null;
  started_at: string; finished_at: string | null; duration_ms: number | null;
  error: string | null; actor_id: string;
}

export interface BackupResult { file_name: string; size_bytes: number; tables: number; files: number }
export interface VerifyResult { ok: boolean; tables: number; files: number; error?: string }
export interface RestoreResult { ok: boolean; schools: number; students: number; detail: Record<string, unknown> }

/** Create a backup run record and execute the backup. */
export async function createBackupRun(tx: Tx, input: { trigger: string; destination: string; actor: string }): Promise<BackupRun> {
  return tx.one<BackupRun>(`insert into platform.backup_runs (status, trigger, destination, started_at, actor_id) values ('running', $1, $2, now(), $3) returning *`,
    [input.trigger, input.destination, input.actor]);
}

/** Run a backup into the given destination directory. Returns the file details. */
export async function runBackup(tx: Tx, run: BackupRun, opts: { destination: string; keep: number }): Promise<BackupResult> {
  const dir = resolve(config.repoRoot, opts.destination);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Clear any interrupted .part files.
  for (const cut of readdirSync(dir).filter((f) => /^elimuvex-.*\.evxb\.part$/.test(f))) rmSync(join(dir, cut));

  const file = join(dir, `elimuvex-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}.evxb`);
  const part = `${file}.part`;
  const c = connection(link());
  try {
    const out = createWriteStream(part, { mode: 0o600 });
    const s = new Sealer(out);
    const dump = spawn(tool('pg_dump'), ['--format=custom', '--no-password', c.url], { env: c.env, stdio: ['ignore', 'pipe', 'pipe'] }).on('error', missing('pg_dump'));
    const ok = finished(dump, 'pg_dump');
    await s.entry('database', dump.stdout as AsyncIterable<Buffer>);
    await ok;
    for (const f of walk(config.storageDir)) await s.entry(`files/${relative(config.storageDir, f).split(sep).join('/')}`, createReadStream(f) as AsyncIterable<Buffer>);
    await s.end();
    const { files, tables } = await verifyInternal(part);
    renameSync(part, file);
    const size_bytes = statSync(file).size;
    return { file_name: file, size_bytes, tables, files };
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  } finally {
    // Retention: keep the newest `keep` backups.
    for (const old of readdirSync(dir).filter((f) => /^elimuvex-\d{8}-\d{6}\.evxb$/.test(f)).sort().reverse().slice(Math.max(1, opts.keep))) {
      rmSync(join(dir, old));
    }
  }
}

/** Verify a backup file: decrypt every byte and read the table of contents. */
export async function verifyBackupFile(fileName: string): Promise<VerifyResult> {
  const file = resolve(backupDir(), fileName);
  try {
    const r = await verifyInternal(file);
    return { ok: true, tables: r.tables, files: r.files };
  } catch (e) {
    return { ok: false, tables: 0, files: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

async function verifyInternal(file: string): Promise<{ tables: number; files: number }> {
  let files = 0, tables = 0;
  await read(file, async (name, pieces) => {
    if (name !== 'database') { files++; return; }
    const p = spawn(tool('pg_restore'), ['--list'], { stdio: ['pipe', 'pipe', 'pipe'] }).on('error', missing('pg_restore'));
    const ok = finished(p, 'pg_restore');
    let list = '';
    p.stdout.on('data', (d) => { list += d; });
    await pour(pieces, p.stdin);
    await ok;
    tables = (list.match(/ TABLE DATA /g) ?? []).length;
  });
  if (!tables) throw new Error('This backup holds no tables.');
  return { files, tables };
}

/** Restore a backup into a separate, empty test database. Returns counts for verification. */
export async function restoreBackupFile(fileName: string, databaseName: string): Promise<RestoreResult> {
  const file = resolve(backupDir(), fileName);
  await verifyInternal(file);

  // Ensure the target database exists and is empty.
  const admin = new pg.Client(link('postgres').href);
  await admin.connect();
  const there = (await admin.query('select 1 from pg_database where datname = $1', [databaseName])).rowCount;
  await admin.end();
  if (there) {
    const c = new pg.Client(link(databaseName).href);
    await c.connect();
    const n = (await c.query("select count(*)::int as n from pg_tables where schemaname not in ('pg_catalog', 'information_schema')")).rows[0].n;
    await c.end();
    if (n) throw new Error(`The database "${databaseName}" is not empty. Restore into a new one.`);
  }

  await bootstrap(link('postgres').href);
  const c = connection(link(databaseName));
  await read(file, async (entry, pieces) => {
    if (entry === 'database') {
      const p = spawn(tool('pg_restore'), ['--exit-on-error', '--single-transaction', '--no-password', '--dbname', c.url], { env: c.env, stdio: ['pipe', 'ignore', 'pipe'] }).on('error', missing('pg_restore'));
      const ok = finished(p, 'pg_restore');
      await pour(pieces, p.stdin);
      await ok;
      return;
    }
    const to = resolve(config.storageDir, entry.slice(6));
    if (!to.startsWith(config.storageDir + sep)) throw new Error(`Refusing an unsafe file name: ${entry}`);
    mkdirSync(dirname(to), { recursive: true });
    const out = createWriteStream(to, { mode: 0o600 });
    await pour(pieces, out);
    if (!out.writableFinished) await once(out, 'finish');
  });

  const db = new pg.Client(link(databaseName).href);
  await db.connect();
  const { schools, students } = (await db.query('select (select count(*) from schools)::int as schools, (select count(*) from students)::int as students')).rows[0];
  const lost = (await db.query('select school_id, id from files')).rows.filter((f) => !existsSync(resolve(config.storageDir, f.school_id, f.id.slice(0, 2), f.id))).length;
  await db.end();
  return { ok: true, schools, students, detail: { lost_files: lost } };
}

export { mb };
