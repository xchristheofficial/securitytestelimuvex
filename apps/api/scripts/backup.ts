// Encrypted backups of the whole installation: the database and the uploaded files, in one file.
//   npm run db:backup                         make one in backups/, check it, keep the newest 14
//   npm run db:backup -- verify <file>        decrypt every byte and read the table of contents
//   npm run db:backup -- restore <file>       into an empty database (see docs/BACKUPS.md)
// Nothing is written unencrypted: pg_dump is piped straight through AES-256-GCM. Needs pg_dump and pg_restore, version 16 or later
// and at least as new as the server. PG_BIN names their folder when they are not on the PATH.
import { spawn, type ChildProcess } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import pg from 'pg';
import { config } from '../src/config.ts';
import { bootstrap } from './migrate.ts';

const MAGIC = Buffer.from('EVXB1\n'), CHUNK = 1 << 20, dir = resolve(config.repoRoot, process.env.BACKUP_DIR ?? 'backups'), KEEP = Number(process.env.BACKUP_KEEP ?? 14);
const tool = (n: string) => (process.env.PG_BIN ? join(process.env.PG_BIN, n) : n);
/** pg_dump must see every school's rows, so it uses the administrator connection, never the server's own. */
const link = (database?: string) => { const u = new URL(process.env.BACKUP_DATABASE_URL ?? config.adminDatabaseUrl); u.pathname = `/${database ?? new URL(config.ownerDatabaseUrl).pathname.slice(1)}`; return u; };
/** The password goes through the environment, so it does not appear in the process list. */
const connection = (u: URL) => { const p = new URL(u); p.password = ''; return { url: p.href, env: { ...process.env, PGPASSWORD: decodeURIComponent(u.password) } }; };
const finished = async (p: ChildProcess, name: string) => { let err = ''; p.stderr!.on('data', (d) => { err += d; }); const [code] = await once(p, 'close'); if (code) throw new Error(`${name} failed: ${err.trim().split('\n').slice(0, 6).join('\n')}`); };
const missing = (name: string) => (e: any) => { console.error(e.code === 'ENOENT' ? `${name} was not found. Install the PostgreSQL client tools, or set PG_BIN to their folder.` : e.message); process.exit(1); };

// ---- the container: named entries, each a run of length-prefixed pieces, sealed in 1 MB chunks.
// Every chunk is numbered and the last one is marked, so a cut, reordered or altered file fails to open.
const nonce = (salt: Buffer, n: number) => { const b = Buffer.alloc(12); salt.copy(b); b.writeUInt32BE(n, 8); return b; };
class Sealer {
  private pending: Buffer[] = []; private size = 0; private n = 0; private salt = randomBytes(8);
  constructor(private out: NodeJS.WritableStream) { out.write(Buffer.concat([MAGIC, this.salt])); }
  private async flush(piece: Buffer, last: boolean) {
    const c = createCipheriv('aes-256-gcm', config.backupKey(), nonce(this.salt, this.n++)); c.setAAD(Buffer.from([last ? 1 : 0]));
    const head = Buffer.alloc(4), body = Buffer.concat([c.update(piece), c.final(), c.getAuthTag()]); head.writeUInt32BE(body.length);
    if (!this.out.write(Buffer.concat([head, body]))) await once(this.out, 'drain');
  }
  async write(b: Buffer) { this.pending.push(b); this.size += b.length; while (this.size >= CHUNK) { const all = Buffer.concat(this.pending); await this.flush(all.subarray(0, CHUNK), false); const rest = Buffer.from(all.subarray(CHUNK)); this.pending = [rest]; this.size = rest.length; } }
  async entry(name: string, from: AsyncIterable<Buffer>) {
    const n = Buffer.from(name), h = Buffer.alloc(4); h.writeUInt32BE(n.length); await this.write(Buffer.concat([h, n]));
    for await (const b of from) { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); if (b.length) { await this.write(l); await this.write(b); } }
    await this.write(Buffer.alloc(4));
  }
  async end() { await this.flush(Buffer.concat(this.pending), true); this.out.end(); await once(this.out, 'finish'); }
}
async function* opened(file: string): AsyncGenerator<Buffer> {
  let buf = Buffer.alloc(0), n = 0, salt: Buffer | null = null, done = false;
  for await (const d of createReadStream(file, { highWaterMark: CHUNK })) {
    buf = Buffer.concat([buf, d as Buffer]);
    if (!salt) { if (buf.length < MAGIC.length + 8) continue; if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('This is not an ELIMUVEX backup.'); salt = Buffer.from(buf.subarray(MAGIC.length, MAGIC.length + 8)); buf = buf.subarray(MAGIC.length + 8); }
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32BE()) {
      const body = buf.subarray(4, 4 + buf.readUInt32BE()); let plain: Buffer | undefined;
      if (done) throw new Error('This backup has extra data at the end.');
      for (const last of [0, 1]) { const c = createDecipheriv('aes-256-gcm', config.backupKey(), nonce(salt, n)); c.setAAD(Buffer.from([last])); c.setAuthTag(body.subarray(-16)); try { plain = Buffer.concat([c.update(body.subarray(0, -16)), c.final()]); done = !!last; break; } catch { /* try as the last chunk */ } }
      if (!plain) throw new Error(n ? 'This backup is damaged and cannot be trusted.' : 'This backup cannot be opened. Either BACKUP_KEY is not the key it was made with, or the file is damaged.');
      n++; buf = buf.subarray(4 + buf.readUInt32BE()); yield plain;
    }
  }
  if (!done || buf.length) throw new Error('This backup is incomplete.');
}
async function read(file: string, each: (name: string, pieces: AsyncIterable<Buffer>) => Promise<void>) {
  const src = opened(file); let buf: Buffer = Buffer.alloc(0);
  const take = async (n: number): Promise<Buffer | null> => { const parts = [buf]; let have = buf.length; while (have < n) { const r = await src.next(); if (r.done) { if (have) throw new Error('This backup is incomplete.'); return null; } parts.push(r.value); have += r.value.length; } const all = parts.length > 1 ? Buffer.concat(parts) : buf; buf = all.subarray(n); return all.subarray(0, n); };
  for (;;) {
    const h = await take(4); if (!h) return;
    const name = (await take(h.readUInt32BE()))!.toString(); let open = true;
    const pieces = (async function* () { for (;;) { const l = (await take(4))!.readUInt32BE(); if (!l) { open = false; return; } yield (await take(l))!; } })();
    await each(name, pieces); if (open) for await (const _ of pieces) { /* skip what the caller did not read */ }
  }
}
async function pour(from: AsyncIterable<Buffer>, to: NodeJS.WritableStream) { let ok = true; to.on('error', () => { ok = false; }); for await (const b of from) if (ok && !to.write(b)) await Promise.race([once(to, 'drain'), once(to, 'close')]).catch(() => {}); to.end(); }
const walk = (d: string): string[] => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])) : []);
const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;

async function create() {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const cut of readdirSync(dir).filter((f) => /^elimuvex-.*\.evxb\.part$/.test(f))) rmSync(join(dir, cut));
  const file = join(dir, `elimuvex-${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}.evxb`), part = `${file}.part`, c = connection(link());
  try {
    const out = createWriteStream(part, { mode: 0o600 }), s = new Sealer(out);
    const dump = spawn(tool('pg_dump'), ['--format=custom', '--no-password', c.url], { env: c.env, stdio: ['ignore', 'pipe', 'pipe'] }).on('error', missing('pg_dump')), ok = finished(dump, 'pg_dump');
    // The database goes first. A file added meanwhile is an extra; the other order could leave a record without its file.
    await s.entry('database', dump.stdout as AsyncIterable<Buffer>); await ok;
    for (const f of walk(config.storageDir)) await s.entry(`files/${relative(config.storageDir, f).split(sep).join('/')}`, createReadStream(f) as AsyncIterable<Buffer>);
    await s.end();
    const { files } = await verify(part); renameSync(part, file); console.log(`${file}\n${mb(statSync(file).size)}, ${files} uploaded files, checked.`);
  } catch (e) { rmSync(part, { force: true }); throw e; }
  for (const old of readdirSync(dir).filter((f) => /^elimuvex-\d{8}-\d{6}\.evxb$/.test(f)).sort().reverse().slice(Math.max(1, KEEP))) { rmSync(join(dir, old)); console.log(`Removed ${old}`); }
}
async function verify(file: string) {
  let files = 0, tables = 0;
  await read(file, async (name, pieces) => {
    if (name !== 'database') { files++; return; }
    const p = spawn(tool('pg_restore'), ['--list'], { stdio: ['pipe', 'pipe', 'pipe'] }).on('error', missing('pg_restore')), ok = finished(p, 'pg_restore'); let list = ''; p.stdout.on('data', (d) => { list += d; });
    await pour(pieces, p.stdin); await ok; tables = (list.match(/ TABLE DATA /g) ?? []).length;
  });
  if (!tables) throw new Error('This backup holds no tables.');
  return { files, tables };
}
async function restore(file: string) {
  await verify(file);
  const name = new URL(config.ownerDatabaseUrl).pathname.slice(1), admin = new pg.Client(link('postgres').href); await admin.connect();
  const there = (await admin.query('select 1 from pg_database where datname = $1', [name])).rowCount; await admin.end();
  if (there) { const c = new pg.Client(link().href); await c.connect(); const n = (await c.query("select count(*)::int as n from pg_tables where schemaname not in ('pg_catalog', 'information_schema')")).rows[0].n; await c.end(); if (n) throw new Error(`The database "${name}" is not empty. Restore into a new one: change the database name in the connection URLs.`); }
  if (walk(config.storageDir).length) throw new Error(`${config.storageDir} already holds files. Set STORAGE_DIR to an empty folder.`);
  await bootstrap(link('postgres').href);
  const c = connection(link());
  await read(file, async (entry, pieces) => {
    if (entry === 'database') { const p = spawn(tool('pg_restore'), ['--exit-on-error', '--single-transaction', '--no-password', '--dbname', c.url], { env: c.env, stdio: ['pipe', 'ignore', 'pipe'] }).on('error', missing('pg_restore')), ok = finished(p, 'pg_restore'); await pour(pieces, p.stdin); await ok; return; }
    const to = resolve(config.storageDir, entry.slice(6)); if (!to.startsWith(config.storageDir + sep)) throw new Error(`Refusing an unsafe file name: ${entry}`);
    mkdirSync(dirname(to), { recursive: true }); const out = createWriteStream(to, { mode: 0o600 }); await pour(pieces, out); if (!out.writableFinished) await once(out, 'finish');
  });
  const db = new pg.Client(link().href); await db.connect();
  const { schools, students } = (await db.query('select (select count(*) from schools)::int as schools, (select count(*) from students)::int as students')).rows[0];
  const lost = (await db.query('select school_id, id from files')).rows.filter((f) => !existsSync(resolve(config.storageDir, f.school_id, f.id.slice(0, 2), f.id))).length; await db.end();
  console.log(`Restored ${schools} schools and ${students} students.${lost ? ` ${lost} uploaded files were already missing when this backup was made.` : ''}`);
}

const [what = 'create', file] = process.argv.slice(2);
try {
  if (what === 'create') await create();
  else if (what === 'verify' && file) { const r = await verify(resolve(file)); console.log(`Good: ${r.tables} tables and ${r.files} uploaded files.`); }
  else if (what === 'restore' && file) await restore(resolve(file));
  else { console.error('Use: create, verify <file> or restore <file>'); process.exit(2); }
} catch (e) { console.error((e as Error).message); process.exit(1); }
